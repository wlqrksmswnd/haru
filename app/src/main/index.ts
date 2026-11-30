import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  net,
  protocol,
  Tray
} from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { electronApp, optimizer } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { matchIntent } from './commands/matcher'
import type { Presentation } from './commands/types'
import { foreground } from './context/foreground'
import { registerHotkey } from './hotkey'
import { listProjects, resolveProject } from './context/projects'
import { Orchestrator, type HaruState } from './orchestrator'
import { createOverlayWindow } from './overlayWindow'
import { realExec } from './shell'
import {
  DEFAULT_CONFIG,
  DEFAULT_MEMORY,
  JsonStore,
  type Config,
  type Memory
} from './store/jsonStore'
import { launchAppTool } from './tools/apps'
import { DevServerManager, realSpawner } from './tools/devServer'
import { checkPortTool, killPortTool } from './tools/ports'
import { openProjectTool } from './tools/vscode'
import { realVoiceProcess, VoiceClient, type VoiceEvent } from './voice/voiceClient'

// The renderer may be served from http://localhost in dev, where file:// images are blocked,
// so the user's character image is served through this scheme instead.
const CHARACTER_SCHEME = 'haru-character'
const CHARACTER_EXTS = ['png', 'gif', 'webp']

protocol.registerSchemesAsPrivileged([
  { scheme: CHARACTER_SCHEME, privileges: { standard: true, secure: true } }
])

let overlay: BrowserWindow | null = null
let tray: Tray | null = null
let servers: DevServerManager | null = null
let voice: VoiceClient | null = null
let orchestrator: Orchestrator | null = null

const bubble = (text: string): Presentation => ({ kind: 'bubble', text })

/** Send to the overlay, waiting for the page if it is still loading. */
function send(channel: string, payload: unknown): void {
  if (!overlay || overlay.isDestroyed()) return
  const wc = overlay.webContents
  if (wc.isLoading()) wc.once('did-finish-load', () => wc.send(channel, payload))
  else wc.send(channel, payload)
}
/** Raw channel; only the orchestrator calls it (as deps.present). Everything else uses notify. */
const present = (p: Presentation): void => send('haru:present', p)
/** Everything shown goes through the orchestrator so a replaced confirm card is also cancelled. */
const notify = (p: Presentation): void => (orchestrator ? orchestrator.notify(p) : present(p))
const setState = (s: HaruState): void => send('haru:state', s)

function sendCharacter(config: JsonStore<Config>): void {
  const file = config.get().characterImage
  if (file && fs.existsSync(file))
    send('haru:character', `${CHARACTER_SCHEME}://current/?v=${Date.now()}`)
}

async function changeCharacter(config: JsonStore<Config>): Promise<void> {
  const r = await dialog.showOpenDialog({
    title: '캐릭터 이미지 선택',
    properties: ['openFile'],
    filters: [{ name: '이미지', extensions: CHARACTER_EXTS }]
  })
  const src = r.filePaths[0]
  if (r.canceled || !src) return
  const ext = path.extname(src).slice(1).toLowerCase()
  if (!CHARACTER_EXTS.includes(ext)) return notify(bubble('png, gif, webp 이미지만 쓸 수 있어요'))
  try {
    const dest = path.join(app.getPath('userData'), `character.${ext}`)
    await fs.promises.copyFile(src, dest)
    config.update((c) => {
      c.characterImage = dest
    })
    sendCharacter(config)
  } catch (e) {
    console.error('[haru] character change failed:', e)
    notify(bubble('캐릭터 이미지를 바꾸지 못했어요'))
  }
}

function start(): void {
  const userData = app.getPath('userData')
  const config = new JsonStore<Config>(
    path.join(userData, 'config.json'),
    DEFAULT_CONFIG(app.getPath('home'))
  )
  config.update(() => {}) // write defaults on first run so the user can edit them
  tray = createTray(() => void changeCharacter(config))
  const memory = new JsonStore<Memory>(path.join(userData, 'memory.json'), DEFAULT_MEMORY)

  protocol.handle(CHARACTER_SCHEME, () => {
    const file = config.get().characterImage
    if (!file) return new Response(null, { status: 404 })
    return net.fetch(pathToFileURL(file).toString())
  })

  overlay = createOverlayWindow()
  sendCharacter(config)

  const exec = realExec
  servers = new DevServerManager(realSpawner, exec, memory, notify, (dir) =>
    JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
  )
  const orch = new Orchestrator({
    match: matchIntent,
    launchApp: (name) => launchAppTool(exec, name, config.get().shortcutDirs),
    checkPort: (port) => checkPortTool(exec, port),
    killPort: (port) => killPortTool(exec, port),
    resolveProject: async (spoken) =>
      resolveProject(
        spoken,
        await foreground(),
        memory.get().lastProject,
        listProjects(config.get().projectRoots)
      ),
    openProject: (p) => openProjectTool(exec, p),
    servers,
    rememberProject: (p) =>
      memory.update((m) => {
        m.lastProject = p.path
      }),
    present,
    setState
  })
  orchestrator = orch

  const onVoice = (e: VoiceEvent): void => {
    switch (e.type) {
      case 'ready':
        console.log(`[haru] voice ready (${e.device})`)
        return
      case 'listening':
        return setState('listening')
      case 'transcript':
        setState('idle')
        orch.handleTranscript(e.text).catch((err) => console.error('[haru]', err))
        return
      case 'error':
        notify(bubble(`음성 인식에 문제가 생겼어요: ${e.message}`))
        return setState('idle')
      case 'crashed':
        notify(bubble('음성 인식이 멈춰서 다시 켜는 중이에요'))
        return setState('idle')
    }
  }
  const voiceDir = process.env.HARU_VOICE_DIR ?? path.resolve(app.getAppPath(), '..', 'voice')
  voice = new VoiceClient(() => realVoiceProcess(voiceDir), onVoice)

  ipcMain.on('haru:action', (e, id: unknown) => {
    if (e.sender !== overlay?.webContents) return
    if (id === 'yes' || id === 'no')
      orch.handleAction(id).catch((err) => console.error('[haru]', err))
  })
  ipcMain.on('haru:interactive', (e, on: unknown) => {
    if (e.sender !== overlay?.webContents) return
    overlay.setIgnoreMouseEvents(on !== true, { forward: true })
  })

  // Last, so a bad hotkey in config.json can never keep the rest of the app from starting.
  const hotkey = config.get().hotkey
  const registered = registerHotkey(globalShortcut.register.bind(globalShortcut), hotkey, () => {
    if (!voice?.isReady) return notify(bubble('준비 중이에요'))
    voice.listen()
    setState('listening')
  })
  if (!registered) {
    console.error(`[haru] failed to register hotkey: ${hotkey}`)
    notify(bubble(`단축키를 등록하지 못했어요: ${hotkey}`))
  }
}

/** Tray with 종료 always; the character item only once config is loaded. */
function createTray(onChangeCharacter?: () => void): Tray {
  const t = new Tray(icon)
  t.setToolTip('Haru')
  t.setContextMenu(
    Menu.buildFromTemplate([
      ...(onChangeCharacter
        ? [
            { label: '캐릭터 이미지 바꾸기', click: onChangeCharacter },
            { type: 'separator' as const }
          ]
        : []),
      { label: '종료', click: () => app.quit() }
    ])
  )
  return t
}

app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.haru.app')
  // F12 opens DevTools in development; Ctrl+R reload is ignored in production.
  app.on('browser-window-created', (_, window) => optimizer.watchWindowShortcuts(window))
  try {
    start()
  } catch (e) {
    console.error('[haru] startup failed:', e)
    tray ??= createTray() // keep the app quittable
  }
})

// Haru lives in the tray; closing the overlay must not quit the app.
app.on('window-all-closed', () => {})

let cleanup: 'pending' | 'running' | 'done' = 'pending'
app.on('before-quit', (e) => {
  if (cleanup === 'done') return
  e.preventDefault()
  if (cleanup === 'running') return
  cleanup = 'running'
  const stopped = servers ? servers.stopAll() : Promise.resolve()
  void stopped.finally(() => {
    voice?.dispose()
    cleanup = 'done'
    app.quit()
  })
})

app.on('will-quit', () => globalShortcut.unregisterAll())
