import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  net,
  powerMonitor,
  protocol,
  safeStorage,
  screen,
  shell,
  Tray
} from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { electronApp, is, optimizer } from '@electron-toolkit/utils'
import Anthropic from '@anthropic-ai/sdk'
import icon from '../../resources/icon.png?asset'
import { createClaudeInterpreter } from './ai/claudeInterpreter'
import { createAskText, describeProject, summarizeFailure } from './ai/oneShot'
import { createScreenAsk } from './ai/screenAsk'
import { createScreenTools } from './screen/capture'
import { createMarker } from './screen/markerWindow'
import { descriptionsOf, refreshDescriptions } from './context/descriptions'
import { readProjectSource } from './context/projectInfo'
import type { AiContext } from './ai/types'
import { matchIntent } from './commands/matcher'
import { HOLD_MS, type PresentMeta, type Presentation } from './commands/types'
import { claudeEventText, type ClaudeEvent } from './claude/events'
import {
  defaultClaudeSettingsPath,
  hasHaruHooks,
  readClaudeSettings,
  withHaruHooks,
  withoutHaruHooks,
  writeClaudeSettings
} from './claude/hookSettings'
import { newToken, startNotifyServer, type NotifyServer } from './claude/notifyServer'
import { isClaudeInFront, showClaudeTool } from './claude/window'
import { foreground, frontWindow, type FrontProgram } from './context/foreground'
import { exeName, isFullscreen, isGame, type WindowInfo } from './game/detect'
import { readGameBarList } from './game/gameBar'
import { GameMode, type Change, type GameSeen } from './game/gameMode'
import { CharacterState } from './characterState'
import { withDot } from './trayIcon'
import { menuTemplate, trayTemplate, type MenuActions, type MenuState, type TrayItems } from './menu'
import { registerHotkey } from './hotkey'
import { listProjects, normalizeAlias, resolveProject } from './context/projects'
import { RecentProjects, SAMPLE_MS } from './context/recentProjects'
import { buildCandidates } from './learn/candidates'
import { HistoryLog } from './learn/history'
import { VoiceStatsLog, type VoiceStat } from './learn/voiceStats'
import { PhraseBook } from './learn/phrases'
import { RuleBook } from './learn/rules'
import { MacroBook } from './learn/macros'
import { Orchestrator, type HaruState } from './orchestrator'
import { TimerBook } from './routine/timers'
import { Scheduler } from './routine/scheduler'
import { Watchers, type Target } from './watch/watchers'
import { typeInto, type TypingDeps } from './tools/typing'
import { pressFor, type PressDeps } from './tools/uiControl'
import { directSpeech, pickControl } from './ai/polish'
import { openChatAndType, type ChatDeps } from './tools/chat'
import { ListenTargets } from './tools/listenTargets'
import type { ChatProfile } from './tools/appProfiles'
import type { ListenTarget } from './tools/uiTypes'
import { RoutineBook } from './routine/routines'
import type { Look } from './overlay'
import { createOverlayWindow, initialLayout, OverlayMover, workAreaAt } from './overlayWindow'
import { isCardAction } from './ui/cardStack'
import { Surfaces } from './ui/surfaces'
import { asSurface, createCardsWindow, createSheetWindow, slidingSurface } from './ui/surfaceWindows'
import { realExec } from './shell'
import { ActionLog } from './safety/actionLog'
import { guardExec, guardHostSpawner, guardMcpSpawner, guardSpawner } from './safety/guard'
import { parseIntegrations, usesKey } from './integrations/config'
import { createKeyWindow, KEY_WINDOW } from './integrations/keyWindow'
import { IntegrationKeys } from './integrations/keyStore'
import { connect } from './integrations/mcpConnection'
import { realMcpSpawner } from './integrations/mcpSpawner'
import { firstStart, IntegrationManager, INTEGRATIONS_PAUSED } from './integrations/manager'
import {
  DEFAULT_CONFIG,
  DEFAULT_MEMORY,
  clampOpacity,
  clampCardSeconds,
  clampFontPx,
  clampSize,
  clampThreshold,
  JsonStore,
  migrateHotkeys,
  type Config,
  type Memory
} from './store/jsonStore'
import { APP_ALIASES, findShortcut, hasShortcutNamed, launchAppTool, listShortcutNames } from './tools/apps'
import { createWindowTools, toDisplays, type Win } from './tools/windows'
import { createDockerTools } from './tools/docker'
import { DevServerManager, realSpawner } from './tools/devServer'
import { DesktopHost, realHostSpawner } from './tools/desktopHost'
import { createFileTools } from './tools/files'
import { HOST_SCRIPT } from './tools/desktopNative'
import { checkPortTool, killPortTool, type PortContext } from './tools/ports'
import { TaskRunner } from './tools/taskRunner'
import { openProjectTool } from './tools/vscode'
import { guessName } from './commands/fuzzyName'
import type { Listen } from './google/oauth'
import { GoogleService } from './google/service'
import { SPOTIFY_PORT } from './spotify/oauth'
import { SpotifyService } from './spotify/service'
import { FollowUp } from './voice/followUp'
import { VoiceSession } from './voice/session'
import { SessionRunner } from './voice/sessionRunner'
import { earlyAllowed, oneShotPlan } from './voice/sessionRoute'
import { Away, goodbyeFor, hotkeyPress, OneShotRecording, WAS_AWAY } from './voice/summon'
import { SpeechTimer } from './voice/speechTimer'
import { pickAnswer } from './voice/twoEars'
import { earlyIntent } from './voice/earlyRun'
import { splitWakeWord } from './commands/wakeWord'
import { buildHints } from './voice/hints'
import { routeTranscript } from './voice/transcriptRoute'
import { AgentRunner, realAgentSpawner } from './agent/agentRunner'
import { AgentService } from './agent/agentService'
import { resolveFolders } from './agent/folders'
import { findClaude, listWorkFiles, oldRunDirs } from './agent/agentFs'
import { recycle } from './safety/recycle'
import { heardFor, type Heard } from './voice/heard'
import {
  realVoiceProcess,
  VoiceClient,
  isSessionEvent,
  type TranscriptSource,
  type VoiceEvent,
  type WakeSettings
} from './voice/voiceClient'

// Dev only: HARU_DATA_DIR points Haru at a throwaway data folder. This must run before anything
// calls app.getPath('userData'); a packaged build never honours it.
if (!app.isPackaged && process.env.HARU_DATA_DIR) {
  app.setPath('userData', process.env.HARU_DATA_DIR)
}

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
let tasks: TaskRunner | null = null
/** The resident PowerShell helper for windows, keys and volume (stage 3.5-2). */
let desktopHost: DesktopHost | null = null
let voice: VoiceClient | null = null
/** Whether Haru stays beside the user and keeps listening (stage 3.6 ①-2). */
let voiceSession: VoiceSession | null = null
let orchestrator: Orchestrator | null = null
let notifyServer: NotifyServer | null = null
let google: GoogleService | null = null
let spotify: SpotifyService | null = null
let integrations: IntegrationManager | null = null
/** The background agent (stage 3.5-5); its hook comes in through notifyServer. */
let agentRunner: AgentRunner | null = null
/** The front-window sampling for "recently viewed project"; stopped on quit. */
let recentTimer: NodeJS.Timeout | null = null
/** Re-reads the Game Bar's game list every 30 minutes; stopped on quit. */
let gameBarTimer: NodeJS.Timeout | null = null
/** Timers, routines and watches (stage 3.5-4); stopped on quit. */
let scheduler: Scheduler | null = null
const GAME_BAR_REFRESH_MS = 30 * 60_000
let quitting = false
/**
 * Hidden by the menu or the hide hotkey (not saved: Haru always starts visible). Only the
 * character hides: the sheet and the cards still show what there is, and go by themselves.
 */
let hidden = false
/** What is shown where (stage 3.6 ③): the sheet, the cards, the character beside them. */
let surfaces: Surfaces | null = null

const bubble = (text: string): Presentation => ({ kind: 'bubble', text })

/** Only web links leave Haru (AI sources, Gmail, Calendar, Meet). */
function openWebUrl(url: string): void {
  try {
    const { protocol } = new URL(url)
    if (protocol === 'http:' || protocol === 'https:') void shell.openExternal(url)
  } catch {
    // not a URL: ignore
  }
}

/**
 * A sign-in's one-shot listener on 127.0.0.1: Google's on a port chosen by the OS (0), Spotify's
 * on its fixed port (a busy port rejects with EADDRINUSE).
 */
const listenLoopbackOn =
  (port: number): Listen =>
  (handler) =>
    new Promise((resolve, reject) => {
      const srv = http.createServer((req, res) => {
        handler(new URL(req.url ?? '/', 'http://127.0.0.1'), (status, html) => {
          res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' })
          res.end(html)
        })
      })
      srv.once('error', reject)
      srv.listen(port, '127.0.0.1', () =>
        resolve({ port: (srv.address() as AddressInfo).port, close: () => srv.close() })
      )
    })
const listenLoopback = listenLoopbackOn(0)

/** Walking the Start Menu on every AI call is slow; shortcuts rarely change. */
const SHORTCUT_NAMES_TTL_MS = 60_000
/** The desktop helper starts this long after the voice is ready (both load at start-up). */
const HOST_START_DELAY_MS = 5_000
/** While the sheet is open the window in front is looked at this often. */
const FRONT_WATCH_MS = 300
/** Watched things are checked this often. */
const WATCH_TICK_MS = 5_000
/** Open windows, front first, for the window tools (get-windows, no PowerShell). */
async function listWindows(): Promise<Win[]> {
  const { openWindows } = await import('get-windows')
  const list = await openWindows()
  return list.map((w) => {
    const full = 'path' in w.owner && w.owner.path ? w.owner.path : ''
    return {
      hwnd: w.id,
      pid: w.owner.processId,
      exe: full ? path.parse(full).name : w.owner.name,
      title: w.title,
      bounds: { ...w.bounds }
    }
  })
}

/** Most used first; names used equally keep their order. */
function byUse(names: string[], uses: Map<string, number>): string[] {
  return names
    .map((name, i) => ({ name, i, n: uses.get(name) ?? 0 }))
    .sort((a, b) => b.n - a.n || a.i - b.i)
    .map((x) => x.name)
}
const VOICE_GAVE_UP = "음성 인식을 켤 수 없어요. 트레이에서 '음성 다시 켜기'를 눌러 주세요"

/** The sheet's window: Haru is in it while it is open, so it is told all that the overlay is. */
let sheetWindow: BrowserWindow | null = null

/** Send to the character, at home and in the sheet, waiting for a page that is still loading. */
function send(channel: string, payload: unknown): void {
  for (const w of [overlay, sheetWindow]) {
    if (!w || w.isDestroyed()) continue
    const wc = w.webContents
    if (wc.isLoading()) wc.once('did-finish-load', () => wc.send(channel, payload))
    else wc.send(channel, payload)
  }
}
/** Raw channel; only the orchestrator calls it (as deps.present). Everything else uses notify. */
const present = (p: Presentation, meta: PresentMeta = { from: 'reply' }): void => {
  surfaces?.present(p, meta)
  // the sentence beside the character now stands with its result
  if (meta.from === 'reply') send('haru:shown', null)
}
/** What Haru heard, beside the character and for the sheet or card of the reply. */
const showSentence = (h: Heard | null): void => {
  send('haru:heard', h)
  surfaces?.heard(h)
}
/** Everything shown goes through the orchestrator so a replaced confirm card is also cancelled. */
const notify = (p: Presentation): void => (orchestrator ? orchestrator.notify(p) : present(p))
const characterState = new CharacterState((s) => {
  send('haru:state', s)
  surfaces?.state(s)
})
/** The orchestrator's side; one-shot recordings use characterState.record(). */
const setState = (s: HaruState): void => characterState.set(s)
/** Notices nobody asked for: they wait while a confirm/choice card waits for its answer. */
const notifyWhenFree = (p: Presentation): void =>
  orchestrator ? orchestrator.notifyWhenFree(p) : present(p)
/** First choice for the Claude Code notice endpoint; a busy port moves to the next free one. */
const NOTIFY_PORT = 47615
const SETTINGS_UNREADABLE = 'Claude Code 설정 파일을 읽지 못했어요'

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
  // Write defaults on first run so the user can edit them. A file that failed to parse has
  // already been moved to config.json.bad-<time>; if that move failed, update() writes nothing.
  config.update(() => {})
  // Undo the first stage-4 build's F7 listen / F8 hide keys (back to F8 listen, 2026-12-06).
  config.update(migrateHotkeys)
  // Before trayItems: the first refreshTray() below already asks hasIntegrations()
  const parsedIntegrations = (): ReturnType<typeof parseIntegrations> =>
    parseIntegrations(config.get().integrations)
  // Never throws: a throw in the voice line handler would swallow the `ready` event.
  const wakeSettings = (): WakeSettings => {
    try {
      const c = config.get()
      return { enabled: c.wakeWordEnabled === true, threshold: clampThreshold(c.wakeThreshold) }
    } catch {
      return { enabled: false, threshold: clampThreshold(undefined) }
    }
  }
  const continuousOn = (): boolean => config.get().continuousListening === true
  const trayItems: TrayItems = {
    onChangeCharacter: () => void changeCharacter(config),
    onRetryVoice: () => {
      if (!voice) return
      voice.retry()
      notify(bubble('음성 인식을 다시 켜는 중이에요'))
      characterState.record('idle')
      refreshTray()
    },
    voiceGaveUp: () => voice?.hasGivenUp ?? false,
    wakeEnabled: () => wakeSettings().enabled,
    wakeState: () => voice?.wakeState ?? 'off',
    onToggleWake: (on) => {
      config.update((c) => {
        c.wakeWordEnabled = on
      })
      voice?.setWake({ ...wakeSettings(), enabled: on })
      refreshTray()
    },
    continuous: {
      enabled: continuousOn,
      toggle: (on) => {
        config.update((c) => {
          c.continuousListening = on
        })
        if (!on) session.dismiss('menu')
        refreshTray()
      }
    },
    claudeNotifyEnabled: () => {
      const r = readClaudeSettings(claudeSettings)
      return r.ok && hasHaruHooks(r.settings)
    },
    onToggleClaudeNotify: (on) => {
      setClaudeHooks(on)
      refreshTray()
    },
    onOpenActionLog: () => {
      const file = path.join(app.getPath('userData'), 'actions.jsonl')
      try {
        if (!fs.existsSync(file)) fs.writeFileSync(file, '', 'utf8')
        void shell.openPath(file)
      } catch (err) {
        console.error('[haru] could not open the action log:', err)
      }
    },
    onVoiceStats: () => orchestrator?.showVoiceStats(),
    googleState: () => google?.state ?? 'disconnected',
    googleEmail: () => google?.email ?? null,
    onGoogleConnect: () => void google?.connect(),
    onGoogleDisconnect: () => void google?.disconnect(),
    spotifyState: () => spotify?.state ?? 'disconnected',
    onSpotifyConnect: () => void spotify?.connect(),
    onSpotifyDisconnect: () => void spotify?.disconnect(),
    hasIntegrations: () => parsedIntegrations().specs.length > 0,
    onIntegrationStatus: () => {
      const lines = integrations?.statusLines() ?? []
      notify({
        kind: 'log',
        title: '연동 상태',
        lines: lines.length ? lines : ['설정한 연동이 없어요'],
        running: false
      })
    },
    onIntegrationKeys: () => integrationKeyWindow.open(),
    onIntegrationRestart: () => {
      // game mode: nothing is started and resting ones stay resting (design 3.2)
      if (integrations?.paused()) return notify(bubble(INTEGRATIONS_PAUSED))
      notify(bubble('연동을 다시 켜는 중이에요'))
      void integrations?.restartAll().then(
        (r) => notify(bubble(r === 'paused' ? INTEGRATIONS_PAUSED : '연동을 다시 켰어요')),
        (err) => console.error('[haru] integrations restart failed:', err)
      )
    }
  }
  /** The one-shot recording under way: sent back during it, what it hears must not undo that. */
  const oneShot = new OneShotRecording()
  // Asked to listen until sent back; what is heard then goes to sessionRunner (made below).
  const session = new VoiceSession({
    now: Date.now,
    setListening: (on, carry) => voice?.setSession(on, carry),
    changed: (beside, why) => {
      if (!beside) {
        oneShot.dismissed()
        sessionRunner.clear()
      }
      characterState.stay(beside)
      refreshTray()
      send('haru:beside', beside)
      surfaces?.beside(beside)
      const goodbye = goodbyeFor(why, orch.waitingCard !== null)
      if (goodbye) notify(bubble(goodbye))
    }
  })
  voiceSession = session
  const plainIcon = nativeImage.createFromPath(icon)
  const dottedIcon = (): Electron.NativeImage => {
    const { width, height } = plainIcon.getSize()
    const bitmap = withDot(plainIcon.toBitmap({ scaleFactor: 1 }), width, height)
    return nativeImage.createFromBitmap(bitmap, { width, height, scaleFactor: 1 })
  }
  /** Whether the tray icon has the dot now: it is set only when that changes. */
  let trayDot = false
  const refreshTray = (): void => {
    if (!tray) return
    if (trayDot !== session.beside) {
      trayDot = session.beside
      tray.setImage(trayDot ? dottedIcon() : plainIcon)
      tray.setToolTip(trayDot ? '하루: 듣고 있어요' : 'Haru')
    }
    tray.setContextMenu(buildTrayMenu({ tray: trayItems, state: menuState(), actions: menuActions }))
  }
  const memory = new JsonStore<Memory>(path.join(userData, 'memory.json'), DEFAULT_MEMORY)

  // Files encrypted with DPAPI (Google token, integration keys): never written in plain text.
  const secretIo = {
    read: (p: string): Buffer | null => {
      try {
        return fs.readFileSync(p)
      } catch {
        return null
      }
    },
    write: (p: string, b: Buffer): void => {
      fs.mkdirSync(path.dirname(p), { recursive: true })
      fs.writeFileSync(p, b)
    },
    remove: (p: string): void => fs.rmSync(p, { force: true }),
    exists: (p: string): boolean => fs.existsSync(p),
    list: (dir: string): string[] => fs.readdirSync(dir)
  }
  const crypt = {
    available: (): boolean => safeStorage.isEncryptionAvailable(),
    encrypt: (t: string): Buffer => safeStorage.encryptString(t),
    decrypt: (b: Buffer): string => safeStorage.decryptString(b)
  }

  // ── Google (Gmail, Calendar): the user's own OAuth client, the token encrypted with DPAPI. ──
  google = new GoogleService({
    dir: userData,
    fetch: (url, init) => fetch(url, init),
    listen: listenLoopback,
    openExternal: openWebUrl,
    io: secretIo,
    crypt,
    now: () => Date.now(),
    timers: {
      set: (fn, ms) => setTimeout(fn, ms),
      clear: (h) => clearTimeout(h as NodeJS.Timeout)
    },
    memory: {
      get: () => memory.get().google,
      set: (g) =>
        memory.update((m) => {
          m.google = g
        })
    },
    notify: (p) => notify(p),
    notifyWhenFree: (p, priority) =>
      orchestrator ? orchestrator.notifyWhenFree(p, { priority }) : present(p),
    copy: (t) => clipboard.writeText(t),
    openUrl: openWebUrl,
    showItemInFolder: (f) => shell.showItemInFolder(f),
    downloads: () => app.getPath('downloads'),
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    safeMode: () => config.get().safeMode,
    onChange: () => refreshTray()
  })

  // ── Claude Code notices: hooks in the user's ~/.claude/settings.json post to Haru. ──
  const claudeSettings = defaultClaudeSettingsPath(app.getPath('home'))
  if (!memory.get().claudeNotify) {
    memory.update((m) => {
      m.claudeNotify = { token: newToken(), port: NOTIFY_PORT }
    })
  }
  /** Turns Haru's hooks on or off; only Haru's own hooks change. False when nothing changed. */
  const setClaudeHooks = (on: boolean): boolean => {
    const r = readClaudeSettings(claudeSettings)
    if (!r.ok) {
      notify(bubble(SETTINGS_UNREADABLE))
      return false
    }
    const cn = memory.get().claudeNotify
    if (on && !cn) return false
    try {
      writeClaudeSettings(
        claudeSettings,
        on && cn ? withHaruHooks(r.settings, cn.port, cn.token) : withoutHaruHooks(r.settings)
      )
      return true
    } catch (e) {
      console.error('[haru] writing Claude Code settings failed:', e)
      notify(bubble('Claude Code 설정 파일을 고치지 못했어요'))
      return false
    }
  }
  const onClaudeEvent = (e: ClaudeEvent): void => {
    void foreground().then((fg) => {
      if (isClaudeInFront(fg)) return // already looking at it
      notifyWhenFree({
        kind: 'bubble',
        text: claudeEventText(e),
        holdMs: HOLD_MS,
        onClick: 'showClaude',
        ...(e.kind === 'permission' ? { tone: 'warning' as const } : {})
      })
    })
  }
  const cn = memory.get().claudeNotify
  if (cn) {
    startNotifyServer({
      token: cn.token,
      port: cn.port,
      onEvent: onClaudeEvent,
      onAgentTool: (body, token) => (agentRunner ? agentRunner.handleHook(body, token) : null)
    })
      .then((srv) => {
        notifyServer = srv
        if (srv.port === cn.port) return
        // The usual port was busy: remember the new one and point existing hooks at it.
        memory.update((m) => {
          m.claudeNotify = { token: cn.token, port: srv.port }
        })
        if (trayItems.claudeNotifyEnabled()) setClaudeHooks(true)
      })
      .catch((e) => console.error('[haru] Claude Code notice endpoint failed to start:', e))
  }
  tray = createTray()

  protocol.handle(CHARACTER_SCHEME, () => {
    const file = config.get().characterImage
    if (!file) return new Response(null, { status: 404 })
    return net.fetch(pathToFileURL(file).toString())
  })

  const charSize = (): number => clampSize(config.get().characterSize)
  const layout = initialLayout(memory.get().characterPos, charSize())
  const win = createOverlayWindow(layout)
  overlay = win
  const sheetWin = createSheetWindow(config.get().sheetGlass === 'solid' ? 'solid' : 'acrylic')
  sheetWindow = sheetWin
  sendCharacter(config)
  const mover = new OverlayMover(
    win,
    layout,
    (side) => send('haru:side', side),
    (pos) =>
      memory.update((m) => {
        m.characterPos = pos
      }),
    charSize()
  )
  send('haru:side', mover.side)
  // Every load, also a reload: a page that starts over must not look as if Haru were resting
  for (const { webContents: wc } of [win, sheetWin])
    wc.on('did-finish-load', () => wc.send('haru:beside', session.beside))
  ipcMain.on('haru:drag', (e, phase: unknown) => {
    if (e.sender !== win.webContents) return
    if (phase === 'start') {
      mover.start()
      ui.dragStart()
    } else if (phase === 'end') {
      mover.end()
      ui.dragEnd()
    }
  })

  // ── The sheet and the cards (stage 3.6 ③) ──
  const cardsWin = createCardsWindow()
  let frontTimer: NodeJS.Timeout | null = null
  /** Only while the sheet is open: the user going to another window closes it. */
  const watchFront = (): void => {
    frontTimer = setTimeout(() => {
      host
        .request({ op: 'front' })
        .then((r) => {
          if (r.ok && r.front) ui.foreground({ hwnd: r.front.hwnd, own: isHaruWindow(r.front) })
        })
        .catch(() => {})
        .finally(() => {
          if (frontTimer !== null && !quitting) watchFront()
        })
    }, FRONT_WATCH_MS)
  }
  const ui = new Surfaces({
    sheet: slidingSurface(sheetWin),
    cards: asSurface(cardsWin),
    character: {
      show: () => void (win.isDestroyed() || win.showInactive()),
      hide: () => void (win.isDestroyed() || win.hide()),
      atHome: (on) => send('haru:home', on),
      pos: () => mover.home,
      size: charSize
    },
    work: () => workAreaAt(mover.home, charSize()),
    now: Date.now,
    fontPx: () => clampFontPx(config.get().sheetFontSize),
    resultMs: () => clampCardSeconds(config.get().resultCardSeconds) * 1000,
    onOpen: (open) => {
      if (frontTimer) clearTimeout(frontTimer)
      frontTimer = null
      if (open) watchFront()
    }
  })
  surfaces = ui
  const moved = (): void => ui.refresh()
  screen.on('display-metrics-changed', moved)
  screen.on('display-removed', moved)
  ipcMain.on('haru:open-sheet', (e) => {
    if (e.sender === win.webContents) ui.openSheet()
  })
  const onSheet = (channel: string, fn: (v: unknown, w: unknown) => void): void =>
    void ipcMain.on(channel, (e, v: unknown, w: unknown) => {
      if (e.sender === sheetWin.webContents) fn(v, w)
    })
  onSheet(
    'haru:sheet:height',
    (px, round) => typeof px === 'number' && typeof round === 'number' && ui.sheetHeight(px, round)
  )
  onSheet('haru:sheet:pin', (on) => ui.pin(on === true))
  onSheet('haru:sheet:close', () => ui.closeSheet())
  onSheet('haru:copy', (text) => typeof text === 'string' && clipboard.writeText(text))
  onSheet('haru:open-url', (url) => typeof url === 'string' && openWebUrl(url))
  ipcMain.on('haru:cards:hover', (e, on: unknown) => {
    if (e.sender === cardsWin.webContents) ui.cardsHover(on === true)
  })

  // ── Game mode and overlay controls (stage 4) ──
  const gameMode = new GameMode()
  let gameBar = new Set<string>()
  /** Set when game mode ends: "다시 듣고 있어요" once the voice process is ready again. */
  let announceReady = false
  const look = (): Look => ({
    size: charSize(),
    opacity: clampOpacity(config.get().characterOpacity),
    resting: gameMode.on
  })
  const sendLook = (): void => send('haru:look', look())
  sendLook()
  const applyGame = (change: Change): void => {
    if (change === null) return
    if (change === 'on') {
      announceReady = false
      session.dismiss('game')
      voice?.pause() // the Python process ends: VRAM, RAM and the microphone are given back
      // MCP servers use CPU, memory and network; the next call after game mode starts them again
      void integrations?.stopAll()
      showSentence(null) // a recording cut short sends nothing more
      oneShot.over()
      characterState.record('idle')
      notify(bubble('게임 모드: 쉬는 중이에요'))
    } else {
      announceReady = true
      voice?.resume()
      notify(bubble('게임 모드를 껐어요. 곧 다시 들을게요'))
    }
    sendLook()
    refreshTray()
  }
  const setHidden = (h: boolean): void => {
    hidden = h
    ui.setHidden(h)
    refreshTray()
  }
  const menuState = (): MenuState => ({
    gameMode: gameMode.on,
    hidden,
    size: charSize(),
    opacity: clampOpacity(config.get().characterOpacity),
    beside: session.beside
  })
  const menuActions: MenuActions = {
    dismiss: () => void session.dismiss('menu'),
    gameMode: (on) => applyGame(gameMode.manual(on)),
    hide: setHidden,
    size: (px) => {
      config.update((c) => {
        c.characterSize = px
      })
      mover.resize(charSize())
      ui.refresh()
      sendLook()
      refreshTray()
    },
    opacity: (o) => {
      config.update((c) => {
        c.characterOpacity = o
      })
      sendLook()
      refreshTray()
    },
    restart: () => {
      if (is.dev) return notify(bubble('개발 중에는 터미널에서 다시 켜 주세요'))
      app.relaunch()
      app.quit()
    },
    quit: () => app.quit()
  }
  refreshTray()
  ipcMain.on('haru:menu', (e) => {
    const from = [win, sheetWin].find((w) => w.webContents === e.sender)
    if (from) Menu.buildFromTemplate(menuTemplate(menuState(), menuActions)).popup({ window: from })
  })
  /** The program in front at the last sample, for "이것도 게임이야". */
  let lastFront: FrontProgram | null = null
  /** The last window in front that is not Haru's own: what "이 창" means. */
  let lastTarget: Target | null = null
  /** The window in front when listening started (F8 or the wake word): where "답장 …" is typed. */
  // Counts only for the listen it was captured for (final review): see tools/listenTargets.ts
  const listenTargets = new ListenTargets()
  const isHaruWindow = (t: ListenTarget): boolean => t.pid === process.pid || t.pid === host.pid()
  /**
   * Asked at once and not awaited: listening goes on while the helper answers. Haru's own window
   * keeps the previous target only if it is under 2 minutes old; a failed answer leaves none.
   * `activate` false: an utterance beside the user, whose window counts only once its command runs.
   */
  const captureListenTarget = (activate = true): number => {
    const id = listenTargets.begin(activate)
    host
      .request({ op: 'front' })
      .then((r) => listenTargets.captured(id, r.ok && r.front ? r.front : null, isHaruWindow))
      .catch(() => listenTargets.captured(id, null, isHaruWindow))
    return id
  }
  const typing: TypingDeps = {
    target: () => listenTargets.current(),
    front: async () => {
      const r = await host.request({ op: 'front' })
      return r.ok && r.front ? r.front : null
    },
    // Not knowing the focus is no refusal: the helper still types only into the front window
    focus: async (hwnd) => {
      const r = await host.request({ op: 'focusInfo', hwnd })
      return r.ok && r.focus ? r.focus : { kind: 'unknown', name: '', className: '', topHwnd: 0 }
    },
    bringFront: async (hwnd) => {
      await host.request({ op: 'show', hwnd, state: 'front' })
    },
    type: async (hwnd, text) => {
      const r = await host.request({ op: 'typeText', hwnd, text })
      return r.ok ? { ok: true } : { ok: false, error: r.error }
    },
    isHaru: isHaruWindow,
    // kind, program and length only
    log: (e) => {
      try {
        actionLog.record({ by: 'haru', command: `${e.op} ${e.exe}`, class: 'ask', result: 'ok', ...e })
      } catch (err) {
        console.warn('[haru] action log', err)
      }
    }
  }
  const onDisplay = (p: FrontProgram): WindowInfo => {
    // get-windows gives screen pixels; Electron's displays are in DIP (scaled monitors).
    const bounds = screen.screenToDipRect(null, p.bounds)
    return { path: p.path, pid: p.pid, bounds, display: screen.getDisplayMatching(bounds).bounds }
  }
  const gameSeen = (p: FrontProgram | null): GameSeen | null => {
    if (!p) return null
    const m = memory.get().games
    const lists = { include: m.include, exclude: m.exclude, gameBar }
    return isGame(onDisplay(p), lists)
      ? { pid: p.pid, exe: exeName(p.path) }
      : null
  }
  const refreshGameBar = (): void => {
    void readGameBarList(realExec).then((s) => {
      gameBar = s
      console.log(`[haru] game bar list: ${s.size}`)
    })
  }
  refreshGameBar()
  gameBarTimer = setInterval(refreshGameBar, GAME_BAR_REFRESH_MS)
  const markGame = (game: boolean): string | null => {
    if (!lastFront) return null
    const exe = exeName(lastFront.path)
    if (!exe) return null
    memory.update((m) => {
      const [add, drop] = game ? [m.games.include, m.games.exclude] : [m.games.exclude, m.games.include]
      if (!add.includes(exe)) add.push(exe)
      const i = drop.indexOf(exe)
      if (i >= 0) drop.splice(i, 1)
    })
    return exe
  }

  // Safety: blocked commands never run; ones that change something go to actions.jsonl.
  const actionLog = new ActionLog(path.join(app.getPath('userData'), 'actions.jsonl'))
  const exec = guardExec(realExec, actionLog, 'haru')
  const spawner = guardSpawner(realSpawner, actionLog, 'haru')

  // ── Spotify (stage 3.5-8): the user's own app (config spotifyClientId), PKCE, token with DPAPI. ──
  spotify = new SpotifyService({
    dir: userData,
    fetch: (url, init) => fetch(url, init),
    listen: listenLoopbackOn(SPOTIFY_PORT),
    openExternal: openWebUrl,
    io: secretIo,
    crypt,
    now: () => Date.now(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    hostname: () => os.hostname(),
    launchSpotify: () =>
      launchAppTool(exec, 'Spotify', config.get().shortcutDirs, memory.get().appAliases),
    clientId: () => config.get().spotifyClientId ?? '', // never in code defaults
    notify: (p) => notify(p),
    onChange: () => refreshTray()
  })

  // ── MCP integrations (stage 3.5-8): started after the voice is ready, tool lists cached. ──
  const integrationKeys = new IntegrationKeys(crypt, secretIo, path.join(userData, 'integration-keys.bin'))
  const mcpSpawner = guardMcpSpawner(realMcpSpawner, actionLog)
  integrations = new IntegrationManager({
    specs: () => parsedIntegrations().specs,
    problems: () => parsedIntegrations().problems,
    keys: integrationKeys,
    connect: (spec, onSpawn) =>
      connect(spec, { spawner: mcpSpawner, fetch: (u, i) => fetch(u, i), env: process.env, onSpawn }),
    memory: {
      get: () => memory.get().integrationTools,
      set: (tools) =>
        memory.update((m) => {
          m.integrationTools = tools
        })
    },
    now: () => Date.now(),
    exec,
    // game mode: a routine's read step or the tray must not start npx meanwhile
    paused: () => gameMode.on
  })
  // Tray "연동 키 넣기": a normal focusable window, unlike the overlay
  const integrationKeyWindow = createKeyWindow({
    names: () =>
      parsedIntegrations()
        .specs.filter((spec) => spec.enabled && usesKey(spec))
        .map((spec) => ({ name: spec.name, label: spec.label })),
    keys: integrationKeys,
    // Game mode rests every server; the next start after it picks up the new key anyway
    onChanged: (name) => {
      if (!gameMode.on) void integrations?.restart(name)
    },
    ipc: ipcMain,
    createWindow: () => {
      const win = new BrowserWindow({
        ...KEY_WINDOW,
        title: '연동 키 넣기',
        resizable: false,
        minimizable: false,
        maximizable: false,
        autoHideMenuBar: true,
        webPreferences: {
          preload: path.join(__dirname, '../preload/index.js'),
          sandbox: false,
          contextIsolation: true,
          nodeIntegration: false
        }
      })
      win.setMenuBarVisibility(false)
      if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
        void win.loadURL(`${process.env['ELECTRON_RENDERER_URL']}/keys.html`)
      } else {
        void win.loadFile(path.join(__dirname, '../renderer/keys.html'))
      }
      return {
        webContents: win.webContents,
        focus: () => win.focus(),
        isDestroyed: () => win.isDestroyed(),
        onClosed: (cb) => void win.on('closed', cb)
      }
    }
  })
  /** Called on every voice `ready`: starts them once per run, never in game mode. */
  const startIntegrationsOnce = firstStart(
    () => void integrations?.startAll(),
    () => quitting || gameMode.on
  )
  // Written each start so an update of the helper's code takes effect; run with -File.
  const hostScript = path.join(app.getPath('userData'), 'desktop-host.ps1')
  try {
    fs.writeFileSync(hostScript, HOST_SCRIPT, 'utf8')
  } catch (e) {
    console.error('[haru] desktop helper script not written:', e)
  }
  const host = new DesktopHost(guardHostSpawner(realHostSpawner, actionLog, 'haru'), {
    scriptPath: hostScript
  })
  desktopHost = host
  // SDK default credentials (ANTHROPIC_API_KEY, or an `ant auth login` profile). Never stored
  // by Haru. A constructor that finds no key throws, which the interpreter reports as noKey.
  const interpreter = createClaudeInterpreter(() => new Anthropic())
  // Short one-off calls: failure summaries (only the error lines are sent) and project
  // descriptions (only the README's first lines and package.json name/description).
  let noKey = false
  // The ring that points at a place on screen (screen questions); made on first use
  const marker = createMarker()
  const askText = createAskText(
    () => new Anthropic(),
    () => {
      noKey = true
    }
  )
  // Quietly, in the background: new projects and those whose README/package.json changed.
  void refreshDescriptions(
    listProjects(config.get().projectRoots),
    memory,
    (src) => describeProject(askText, src),
    readProjectSource,
    () => noKey
  ).then(
    (n) => console.log(`[haru] descriptions +${n}`),
    (e) => console.error('[haru] descriptions failed:', e)
  )
  // Phrase learning: templates in memory.json, the history next to it (this PC only).
  const phrases = new PhraseBook(memory)
  // "기억해" rules: the user's own words, sent to the AI with each sentence it reads.
  const ruleBook = new RuleBook(memory)
  // Macros: one name that runs several commands ("집중 모드").
  const macroBook = new MacroBook(memory)
  const history = new HistoryLog(path.join(app.getPath('userData'), 'history.jsonl'))
  // stage 3.6 ①: speech end → reaction times and ear stats, no sentences
  const voiceStats = new VoiceStatsLog(path.join(app.getPath('userData'), 'voiceStats.jsonl'))
  const speechTimer = new SpeechTimer()
  // Reminders and timers: memory.json, so they survive a restart
  const timerBook = new TimerBook(
    {
      get: () => memory.get().timers ?? [],
      set: (t) => memory.update((m) => void (m.timers = t))
    },
    Date.now
  )
  // The background agent (stage 3.5-5): claude -p on the user's plan, every tool call judged here
  const agentRoot = path.join(app.getPath('userData'), 'agent')
  const runner = new AgentRunner({
    claudePath: () =>
      findClaude({
        exists: (p) => fs.existsSync(p),
        home: app.getPath('home'),
        appData: app.getPath('appData'),
        pathEnv: process.env.PATH ?? ''
      }),
    spawn: realAgentSpawner,
    exec,
    now: () => new Date(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (t) => clearTimeout(t as NodeJS.Timeout),
    home: app.getPath('home'),
    agentRoot,
    // null until the notify server listens: the agent never runs without its judge
    hookPort: () => notifyServer?.port ?? null,
    env: process.env,
    mkdir: (d) => fs.mkdirSync(d, { recursive: true }),
    listFiles: listWorkFiles,
    log: actionLog,
    onDone: (r, task) => agentService.onDone(r, task)
  })
  agentRunner = runner
  const agentService = new AgentService({
    runner,
    resolveFolders: (names) =>
      resolveFolders(names, {
        known: (f) => app.getPath(f),
        listDirs: async (d) =>
          (await fs.promises.readdir(d, { withFileTypes: true }))
            .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
            .map((e) => path.join(d, e.name)),
        home: app.getPath('home')
      }),
    now: Date.now,
    openPath: (p) => shell.openPath(p),
    reveal: (p) => shell.showItemInFolder(p),
    notify: notifyWhenFree,
    progress: (p) => orchestrator?.progress(p)
  })
  // Run folders older than 30 days go to the recycle bin, quietly
  void fs.promises
    .readdir(agentRoot)
    .then((names) =>
      recycle(
        (p) => shell.trashItem(p),
        oldRunDirs(names, new Date()).map((n) => path.join(agentRoot, n)),
        actionLog,
        'haru'
      )
    )
    .catch(() => {})
  // Watching a download or a window (stage 3.5-4): in memory only, checked without the AI
  let lastWatchTick = 0
  const watchers = new Watchers({
    now: Date.now,
    listDownloads: async () => {
      try {
        const dir = app.getPath('downloads')
        const names = await fs.promises.readdir(dir)
        // the write time tells a download in progress from a partial file left over
        return await Promise.all(
          names.map(async (name) => ({
            name,
            modified: await fs.promises.stat(path.join(dir, name)).then((st) => st.mtimeMs, () => 0)
          }))
        )
      } catch {
        return []
      }
    },
    // IsWindow through the helper: get-windows leaves out a window a modal dialog disabled
    windowExists: async (hwnd) => {
      const r = await desktopHost?.request({ op: 'exists', hwnd })
      if (r?.ok && typeof r.exists === 'boolean') return r.exists
      return (await listWindows()).some((w) => w.hwnd === hwnd)
    },
    // Windows OCR through the helper; a timed-out read is skipped (unavailable), not an end
    readText: async (hwnd) => {
      const r = await desktopHost?.request({ op: 'ocr', hwnd }).catch(() => null)
      if (!r) return 'unavailable'
      if (r.ok) return r.text ?? ''
      if (r.error === 'minimized') return 'minimized'
      if (r.error === 'no window') return 'gone'
      return 'unavailable'
    },
    notify: (p) => (orchestrator ? orchestrator.notifyWhenFree(p, { priority: true }) : present(p)),
    reveal: (file) => shell.showItemInFolder(path.join(app.getPath('downloads'), file))
  })
  const routineBook = new RoutineBook(
    {
      get: () => memory.get().routines ?? [],
      set: (r) => memory.update((m) => void (m.routines = r))
    },
    Date.now
  )
  let shortcutNames: { names: string[]; at: number } | null = null
  const appNames = async (): Promise<string[]> => {
    if (!shortcutNames || Date.now() - shortcutNames.at >= SHORTCUT_NAMES_TTL_MS) {
      shortcutNames = { names: await listShortcutNames(config.get().shortcutDirs), at: Date.now() }
    }
    return shortcutNames.names
  }
  const projectNames = (): string[] => listProjects(config.get().projectRoots).map((p) => p.name)
  // Names (never paths) plus one-line descriptions; the ones used most come first.
  const aiContext = async (): Promise<AiContext> => {
    const used = history.frequency()
    const g = google?.aiContext()
    return {
      apps: byUse(await appNames(), used.apps),
      projects: byUse(projectNames(), used.projects),
      descriptions: descriptionsOf(listProjects(config.get().projectRoots), memory.get()),
      rules: ruleBook.list(),
      ...(g ? { google: g } : {}),
      // the spotify tool bundle only when it can do something (stage 3.5-8)
      ...(spotify?.connected() ? { spotify: true } : {})
    }
  }
  // Whisper hint words: the apps and projects used most, by the names the user says.
  const hintWords = (): string[] => {
    const used = history.frequency()
    const apps = [...used.apps.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name)
    return buildHints({
      apps: [...apps, ...Object.keys(APP_ALIASES), ...Object.keys(memory.get().appAliases)],
      projects: byUse(projectNames(), used.projects)
    })
  }
  const updateHints = (): void => {
    const words = hintWords()
    if (voice?.setHints(words)) console.log(`[haru] hints ${words.join(' ')}`)
  }
  const candidates = async (text: string) => {
    const used = history.frequency()
    const m = memory.get()
    return buildCandidates(text, {
      projects: [...byUse(projectNames(), used.projects), ...Object.keys(m.projectAliases)],
      apps: [...(await appNames()), ...Object.keys(APP_ALIASES), ...Object.keys(m.appAliases)],
      kinds: used.kinds
    })
  }
  // "서버 켜줘" with no name: the project the user has been looking at in VS Code lately.
  const recent = new RecentProjects()
  // Game mode rides on the same 5-second sampling (no PowerShell: get-windows).
  const sampleFront = (): void => {
    recentTimer = null
    void frontWindow()
      .then((fw) => {
        recent.sample(fw.info, Date.now())
        lastFront = fw.program
        const p = fw.program
        if (p && p.pid !== process.pid) lastTarget = { hwnd: p.hwnd, title: p.title, pid: p.pid }
        applyGame(gameMode.sample(gameSeen(fw.program), isAlive))
        ui.fullscreen(p !== null && isFullscreen(onDisplay(p)))
      })
      .catch((e) => console.error('[haru] front window sample failed:', e))
      .finally(() => {
        // Chained, not setInterval: a slow PowerShell start must not stack calls.
        if (!quitting) recentTimer = setTimeout(sampleFront, SAMPLE_MS)
      })
  }
  recentTimer = setTimeout(sampleFront, SAMPLE_MS)
  const devServers = new DevServerManager(spawner, exec, memory, notifyWhenFree, (dir) =>
    JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
  )
  servers = devServers
  /** Who owns a port: Haru's own servers first, then the known project folders. */
  const portContext = (): PortContext => ({
    owned: devServers.ownedPids(),
    projects: listProjects(config.get().projectRoots)
  })
  // Results come unasked, possibly while a confirm card waits: they wait for it (notifyWhenFree).
  const taskRunner = new TaskRunner(
    spawner,
    exec,
    memory,
    notifyWhenFree,
    undefined,
    undefined,
    (lines) => summarizeFailure(askText, lines)
  )
  tasks = taskRunner
  // Windows, volume, media keys (stage 3.5-2): Haru's own windows and processes are left alone
  const desktop = createWindowTools({
    host,
    listWindows,
    displays: () =>
      toDisplays(
        screen.getAllDisplays(),
        (r) => screen.dipToScreenRect(null, r),
        screen.getPrimaryDisplay().id
      ),
    findShortcut: (name) =>
      findShortcut(name, config.get().shortcutDirs, memory.get().appAliases[normalizeAlias(name)]),
    selfPids: () => [
      process.pid,
      ...app.getAppMetrics().map((m) => m.pid),
      ...(host.pid() !== null ? [host.pid() as number] : []),
      ...devServers.ownedPids().keys()
    ]
  })
  // Pressing a named button with UI Automation (stage 3.5-7)
  const pressing: PressDeps = {
    windowFor: async (name) => {
      if (name === null) {
        // the same target typing uses: only the one captured for this listen
        const t = typing.target()
        return t && !isHaruWindow(t) ? t : null
      }
      const w = await desktop.windowFor(name)
      return w ? { hwnd: w.hwnd, pid: w.pid, exe: w.exe, title: w.title, className: '', elevated: false } : null
    },
    list: async (hwnd) => {
      const r = await host.request({ op: 'uiaList', hwnd })
      return r.ok && r.controls ? r.controls : []
    },
    press: async (hwnd, id, action) => {
      const r = await host.request({ op: 'uiaPress', hwnd, id, action })
      // the toggle after the press: pressFor says so when it is not what was asked
      if (!r.ok) return { ok: false, error: r.error }
      return r.toggle ? { ok: true, toggle: r.toggle } : { ok: true }
    },
    pick: (spoken, names) => pickControl(askText, spoken, names),
    safeMode: () => config.get().safeMode,
    // kind, program, button name and the real result (ok/fail) only
    log: (e) => {
      try {
        actionLog.record({ by: 'haru', command: `${e.op} ${e.exe}`, class: 'ask', ...e })
      } catch (err) {
        console.warn('[haru] action log', err)
      }
    },
    front: typing.front,
    bringFront: typing.bringFront
  }
  // KakaoTalk / Discord rooms: the name is typed and the message put in, never sent (stage 3.5-7)
  const sameProfileExe = (w: Win, p: ChatProfile): boolean => w.exe.replace(/\.exe$/i, '').toLowerCase() === p.exe.toLowerCase()
  const chatting: ChatDeps = {
    // The window list has no class: chat.ts picks the main window by title (unique for KakaoTalk)
    // and checks it again with the helper's front, which has the real class
    windows: async (p) =>
      (await listWindows())
        .filter((x) => sameProfileExe(x, p))
        .map((w) => ({ hwnd: w.hwnd, pid: w.pid, exe: w.exe, title: w.title, className: '', elevated: false })),
    bringFront: typing.bringFront,
    front: typing.front,
    focus: typing.focus,
    chord: async (hwnd, keys) => (await host.request({ op: 'chord', hwnd, keys })).ok,
    type: typing.type,
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    rewrite: (msg) => directSpeech(askText, msg),
    // kind, program and length only: no name, no message
    log: (e) => {
      try {
        actionLog.record({ by: 'haru', command: `${e.op} ${e.exe}`, class: 'ask', result: 'ok', ...e })
      } catch (err) {
        console.warn('[haru] action log', err)
      }
    }
  }
  const orch = new Orchestrator({
    match: matchIntent,
    launchApp: (name) =>
      launchAppTool(exec, name, config.get().shortcutDirs, memory.get().appAliases),
    checkPort: (port) => checkPortTool(exec, port, portContext),
    killPort: (port) => killPortTool(exec, port, portContext, (p) => devServers.stop(p)),
    resolveProject: async (spoken) =>
      resolveProject(
        spoken,
        await foreground(),
        memory.get().lastProject,
        listProjects(config.get().projectRoots),
        memory.get().projectAliases,
        recent.mostViewed(Date.now())
      ),
    openProject: (p) => openProjectTool(exec, p),
    servers: devServers,
    tasks: taskRunner,
    ai: { interpreter, context: aiContext },
    rules: ruleBook,
    macros: macroBook,
    voiceStats,
    learning: {
      match: (text) => phrases.match(text),
      learn: (text, intent, spokenName) => phrases.learn(text, intent, spokenName),
      used: (key) => phrases.used(key),
      forget: (key) => phrases.forget(key),
      candidates,
      record: (e) => history.record(e),
      stats: () => ({ phrases: phrases.count(), noAiRate: history.noAiRate(7), local7d: history.noAiCount(7) }),
      budget: () => history.aiBudget()
    },
    rememberProject: (p) =>
      memory.update((m) => {
        m.lastProject = p.path
      }),
    learnAlias: (kind, spoken, target) =>
      memory.update((m) => {
        const aliases = kind === 'app' ? m.appAliases : m.projectAliases
        aliases[normalizeAlias(spoken)] = target
      }),
    guessName: async (kind, spoken) => {
      const m = memory.get()
      const names =
        kind === 'app'
          ? [...Object.keys(APP_ALIASES), ...Object.keys(m.appAliases), ...(await appNames())]
          : [...projectNames(), ...Object.keys(m.projectAliases)]
      return guessName(spoken, names)
    },
    copy: (text) => clipboard.writeText(text),
    // The orchestrator only passes http(s) source links; checked again before leaving Haru.
    openUrl: openWebUrl,
    showClaude: () => showClaudeTool(exec),
    google: google.tools,
    ...(spotify ? { spotify } : {}),
    appNamed: (name) =>
      hasShortcutNamed(name, config.get().shortcutDirs, memory.get().appAliases[normalizeAlias(name)]),
    desktop,
    docker: createDockerTools(exec, { safeMode: () => config.get().safeMode }),
    files: createFileTools({
      host,
      home: app.getPath('home'),
      knownPath: (f) => app.getPath(f),
      projectPath: async (name) => {
        const r = resolveProject(name, null, null, listProjects(config.get().projectRoots), memory.get().projectAliases)
        return 'project' in r ? r.project.path : null
      },
      openPath: (p) => shell.openPath(p),
      reveal: (p) => shell.showItemInFolder(p),
      exists: (p) => fs.existsSync(p),
      isDir: (p) => {
        try {
          return fs.statSync(p).isDirectory()
        } catch {
          return false
        }
      },
      recentDir: path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Recent'),
      listRecent: async (dir) => {
        const names = (await fs.promises.readdir(dir)).filter((n) => n.toLowerCase().endsWith('.lnk'))
        const out: { path: string; mtime: number }[] = []
        for (const n of names) {
          const p = path.join(dir, n)
          try {
            out.push({ path: p, mtime: (await fs.promises.stat(p)).mtimeMs })
          } catch {
            // gone meanwhile
          }
        }
        return out
      },
      now: () => Date.now(),
      // This PC's index held no user folders (2026-12-07): file names are walked when it finds nothing.
      // names and types only; the walk stats just the matches (review: a big photo folder)
      readDir: async (dir) =>
        (await fs.promises.readdir(dir, { withFileTypes: true }))
          .filter((e) => !e.isSymbolicLink())
          .map((e) => ({ name: e.name, isDir: e.isDirectory() })),
      mtime: async (p) => (await fs.promises.stat(p)).mtimeMs,
      walkRoots: (['desktop', 'documents', 'downloads', 'pictures', 'music', 'videos'] as const).map((f) =>
        app.getPath(f)
      )
    }),
    clipboard: { read: () => clipboard.readText() },
    askText,
    noAiKey: () => noKey,
    // stage 3.5-6: screen questions; Haru's own windows are left out of the photo
    screen: createScreenTools({
      ownWindows: () => [overlay, sheetWin, cardsWin, marker.window()].filter((w): w is BrowserWindow => w !== null),
      marker
    }),
    askScreen: createScreenAsk(() => new Anthropic()),
    typeText: (text) => typeInto(typing, text),
    pressControl: (i) => pressFor(pressing, i),
    chatMessage: (i) => openChatAndType(chatting, i),
    dictate: () => {
      const began = voice?.dictate() ?? false
      if (began) oneShot.started()
      return began
    },
    games: {
      mark: markGame,
      mode: (on) => {
        const change = gameMode.manual(on)
        if (change === null) notify(bubble(on ? '이미 게임 모드예요' : '게임 모드가 아니에요'))
        else applyGame(change)
      }
    },
    timers: timerBook,
    routines: routineBook,
    watchers,
    watchTarget: () => lastTarget,
    tasksRunning: () => taskRunner.busy(),
    claudeNotifyOn: () => trayItems.claudeNotifyEnabled(),
    agent: agentService,
    // stage 3.5-8: MCP integrations; actions.jsonl gets the argument names only, never values
    integrations: integrations ?? undefined,
    safeMode: () => config.get().safeMode,
    logAction: (e) => {
      try {
        actionLog.record({ by: 'haru', command: `mcp ${e.integration} ${e.tool}`, class: 'ask', ...e })
      } catch (err) {
        console.error('[haru] action log failed:', err)
      }
    },
    present: (p, meta) => {
      if (p.kind !== 'progress') {
        speechTimer.reacted() // the first thing shown after speech ends
        sessionRunner.reacted()
      }
      present(p, meta)
    },
    close: () => ui.dismissShown(),
    ui: {
      closeSheet: () => ui.closeSheet(),
      newChat: () => ui.newChat(),
      copyText: (which) => ui.copyText(which),
      font: (step) => {
        const px = clampFontPx(clampFontPx(config.get().sheetFontSize) + step)
        config.update((c) => void (c.sheetFontSize = px))
        ui.refresh()
        return px
      }
    },
    setState
  })
  orchestrator = orch
  // Speech heard while Haru stays beside the user (stage 3.6 ①-2)
  const sessionRunner = new SessionRunner({
    now: Date.now,
    session,
    orch,
    match: matchIntent,
    learned: (t) => {
      const fits = phrases.match(t)
      return fits.length === 1 ? fits[0] : null
    },
    targets: { begin: () => captureListenTarget(false), use: (id) => listenTargets.use(id) },
    heard: (h) => {
      if (hidden && h && !h.final) return // as heardFor: no live text while hidden
      showSentence(h)
    },
    state: (s) => characterState.hear(s),
    stats: (s) => {
      voiceStats.record(s)
      if (s.ignored === undefined) updateHints() // a command was handled: the most used names may have changed
    },
    notify: (text) => notifyWhenFree(bubble(text)),
    log: (line) => console.log(`[haru] ${line}`)
  })
  // Locked or asleep nobody is there to talk to Haru: she rests, and says so once on the way back
  const away = new Away()
  const leave = (how: 'lock' | 'sleep'): void => away.left(how, session.dismiss(how))
  const comeBack = (how: 'lock' | 'sleep'): void => {
    if (away.back(how)) notifyWhenFree({ kind: 'bubble', text: WAS_AWAY, holdMs: HOLD_MS })
  }
  powerMonitor.on('lock-screen', () => leave('lock'))
  powerMonitor.on('suspend', () => leave('sleep'))
  powerMonitor.on('unlock-screen', () => comeBack('lock'))
  powerMonitor.on('resume', () => comeBack('sleep'))
  scheduler = new Scheduler({
    now: Date.now,
    every: (ms, fn) => {
      const h = setInterval(fn, ms)
      return () => clearInterval(h)
    },
    tasks: [
      () => ui.tick(),
      () => agentService.tick(),
      () => orch.checkTimers(),
      () => void orch.checkRoutines().catch((e) => console.error('[haru] routine', e)),
      () => {
        // every 5 seconds; with nothing watched tick() does nothing
        if (Date.now() - lastWatchTick < WATCH_TICK_MS) return
        lastWatchTick = Date.now()
        void watchers.tick()
      }
    ]
  })
  scheduler.start()
  google.start()

  const storeWarnings = [config, memory].map(storeWarning).filter((w) => w !== null)
  if (storeWarnings.length) notify(bubble(storeWarnings.join(' / ')))

  const followUp = new FollowUp(() => {
    const began = voice?.followUp() ?? false
    if (began) oneShot.started()
    return began
  })
  /** sherpa's final live text of the recording under way (speechEnd), for the two ears. */
  let lastPartial: string | null = null
  /** Ends this speech's timing and writes its voice stats line (kinds and times only). */
  const finishVoice = (
    source: TranscriptSource,
    extra: Omit<VoiceStat, 'at' | 'source' | 'by' | 'asrMs' | 'firstMs' | 'doneMs'> = {}
  ): void => {
    const start = speechTimer.startedAt
    const times = speechTimer.done()
    if (start === null || times === null) return
    const l = orch.lastLogged
    const early = orch.lastEarly
    voiceStats.record({
      source,
      ...(l && l.at >= start ? { by: l.by } : {}),
      ...times,
      ...(early ? { early } : {}),
      ...extra
    })
  }
  const onVoice = (e: VoiceEvent): void => {
    // Heard beside the user: never the old road below
    if (isSessionEvent(e)) return sessionRunner.onEvent(e)
    const showHeard = (ignored = false, ev: VoiceEvent = e): void => {
      const h = heardFor(ev, { hidden, ignored })
      if (h !== undefined) showSentence(h)
    }
    switch (e.type) {
      case 'ready':
        console.log(`[haru] voice ready (${e.device})`)
        // Its C# compiles in about a second: started ahead so the first window command is quick
        setTimeout(() => {
          if (!quitting) host.start()
        }, HOST_START_DELAY_MS)
        startIntegrationsOnce()
        if (announceReady) {
          announceReady = false
          notify(bubble('다시 듣고 있어요'))
        }
        return
      case 'listening':
        lastPartial = null
        oneShot.started()
        return characterState.record('listening')
      case 'wake':
        captureListenTarget()
        oneShot.started()
        return characterState.record('listening')
      case 'partial':
        return showHeard()
      case 'speechEnd': {
        speechTimer.ended()
        lastPartial = e.partial
        // A safe rule command in sherpa's final text runs now, before Whisper (stage 3.6 ①)
        const intent =
          orch.waitingCard === null && earlyAllowed(e.source, oneShot.sentBack)
            ? earlyIntent(e.partial, e.source, matchIntent)
            : null
        if (intent && (e.source === 'hotkey' || e.source === 'wake')) {
          console.log(`[haru] early run: ${intent.kind}`)
          // the words as the history keeps them for Whisper's sentence: without the wake word
          const said = e.source === 'wake' ? splitWakeWord(e.partial).rest.trim() : e.partial.trim()
          orch.runEarly(intent, e.source, said).catch((err) => console.error('[haru]', err))
        }
        return
      }
      case 'transcript': {
        speechTimer.heard()
        const empty = e.empty ? { empty: e.empty } : {}
        const partial = lastPartial
        lastPartial = null
        characterState.record('idle')
        // Called, or sent back (stage 3.6 ①-2). Not called to stay while the PC is locked: nobody is there
        const plan = oneShotPlan(e.text, e.source, {
          calls: continuousOn() && !away.away,
          beside: session.beside,
          sentBack: oneShot.over()
        })
        if (plan === 'called' || plan === 'dismiss' || plan === 'drop') {
          showHeard(true)
          console.log(`[haru] ${e.source}: ${plan}`)
          if (orch.dropEarly()) console.log('[haru] early run kept, Whisper sentence dropped')
          finishVoice(e.source, empty)
          if (plan === 'called') session.summon('wake', true)
          else if (plan === 'dismiss') session.dismiss('said')
          return
        }
        if (plan === 'summon') session.summon('wake', false)
        // F8 was pressed during this recording: these were the first words after it
        const spokenAt = speechTimer.startedAt
        const usesFirstWords = (): void => {
          if (spokenAt !== null && session.isFresh(spokenAt)) session.useFresh()
        }
        // A card waits for a short answer: read it with both recognizers (stage 3.6 ①)
        let text = e.text
        let ear: { ear?: 'sherpa' } = {}
        if (orch.waitingCard !== null && e.source !== 'dictation') {
          const pick = pickAnswer(e.text, partial)
          if (pick && 'conflict' in pick) {
            // yes and no heard at once: the card stays as it is and is asked again by ear, not guessed
            console.log('[haru] two ears disagree on the answer, listening again')
            finishVoice(e.source, { ...empty, ear: 'conflict' })
            showHeard(true)
            usesFirstWords()
            if (session.beside) sessionRunner.cardOpened(true)
            else if (plan !== 'once' && followUp.again()) console.log('[haru] follow-up listening')
            return
          }
          if (pick?.from === 'sherpa') {
            text = pick.text
            ear = { ear: 'sherpa' }
          }
        }
        const route = routeTranscript(
          text,
          e.source,
          (t) => phrases.match(t).length > 0 || macroBook.find(t) !== null,
          orch.waitingCard !== null
        )
        // Before the result, so the line is there when the bubble or card shows
        showHeard(route.kind === 'ignore', { ...e, text })
        if (route.kind === 'dictation') {
          // typed into the window listening started in; the recording itself took no new target
          const typed = orch
            .dictated(route.text)
            .catch((err) => console.error('[haru]', err))
            .finally(() => finishVoice(e.source, empty))
          sessionRunner.during(typed)
          return
        }
        if (route.kind === 'ignore') {
          console.log(`[haru] ${e.source} ignored: ${route.reason}`) // never the words: nobody said them to Haru
          if (orch.dropEarly()) console.log('[haru] early run kept, Whisper sentence dropped')
          finishVoice(e.source, { ...empty, ...ear })
          return
        }
        if (route.text.trim() !== '') usesFirstWords()
        const besideBefore = session.beside
        const work = orch
          .handleTranscript(route.text, {
            ai: route.ai,
            aiOnNameMiss: route.aiOnNameMiss,
            source: e.source === 'dictation' ? 'hotkey' : e.source // dictation went to dictated() above
          })
          .catch((err) => console.error('[haru]', err))
          .finally(() => {
            finishVoice(e.source, { ...empty, ...ear })
            updateHints() // the most used names may have changed
          })
        // What is said next waits for it. A card may then wait for an answer: no wake word needed for
        // a few seconds. Beside the user Haru listens anyway (a card seen only after the time limit may
        // be another command's); sent back meanwhile, she does not listen again by herself
        sessionRunner.during(work, (inTime) => {
          if (session.beside) {
            if (inTime) sessionRunner.cardOpened(true)
          } else if (!besideBefore && plan !== 'once' && followUp.afterSpeech(orch.waitingCard))
            console.log('[haru] follow-up listening')
        })
        return
      }
      case 'wakeStatus':
        if (e.state === 'unavailable')
          console.log(`[haru] wake word unavailable: ${e.reason ?? ''}`)
        return refreshTray()
      case 'error':
        showHeard()
        notify(bubble(`음성 인식에 문제가 생겼어요: ${e.message}`))
        oneShot.over()
        return characterState.record('idle')
      case 'crashed':
        sessionRunner.clear() // still beside: the new process goes on listening
        showHeard()
        notify(bubble('음성 인식이 멈춰서 다시 켜는 중이에요'))
        refreshTray() // wake state went back to 'off'
        oneShot.over()
        return characterState.record('idle')
      case 'gaveUp':
        session.dismiss('voice')
        showHeard()
        announceReady = false
        notify(bubble(VOICE_GAVE_UP))
        refreshTray() // wake state went back to 'off'
        oneShot.over()
        return characterState.record('idle')
    }
  }
  const voiceDir = process.env.HARU_VOICE_DIR ?? path.resolve(app.getAppPath(), '..', 'voice')
  voice = new VoiceClient(() => realVoiceProcess(voiceDir), onVoice, { wakeSettings })
  updateHints()

  ipcMain.on('haru:act', (e, n: unknown, id: unknown) => {
    const from = e.sender === sheetWin.webContents ? 'sheet' : e.sender === cardsWin.webContents ? 'cards' : null
    if (from === null || typeof n !== 'number' || !isCardAction(id)) return
    const action = ui.act(from, n, id)
    if (action) orch.handleAction(action).catch((err) => console.error('[haru]', err))
  })
  // The sheet takes the mouse everywhere; the character and the cards only where they are drawn
  ipcMain.on('haru:interactive', (e, on: unknown) => {
    const w = [win, cardsWin].find((x) => !x.isDestroyed() && x.webContents === e.sender)
    w?.setIgnoreMouseEvents(on !== true, { forward: true })
  })

  // Last, so a bad hotkey in config.json can never keep the rest of the app from starting.
  const register = globalShortcut.register.bind(globalShortcut)
  const failed: string[] = []
  const { hotkey, hideHotkey } = config.get()
  const listenOk = registerHotkey(register, hotkey, () => {
    const press = hotkeyPress({
      gameMode: gameMode.on,
      gaveUp: voice?.hasGivenUp ?? false,
      ready: voice?.isReady ?? false,
      continuous: continuousOn(),
      beside: session.beside,
      followingUp: voice?.isFollowingUp ?? false
    })
    if (press === 'gameMode') return notify(bubble('게임 모드라 쉬는 중이에요'))
    if (press === 'gaveUp') return notify(bubble(VOICE_GAVE_UP))
    if (press === 'notReady') return notify(bubble('준비 중이에요'))
    if (press === 'dismiss') return void session.dismiss('hotkey')
    if (press === 'listen' || press === 'takeOver') {
      if (!voice?.listen()) return notify(bubble('듣고 있어요'))
      captureListenTarget() // not awaited; the front window is still the one the user was in
      oneShot.started()
      characterState.record('listening')
    }
    if (press !== 'listen') session.summon('hotkey', true)
  })
  if (!listenOk) failed.push(`듣기 ${hotkey}`)
  // No hide key by default: hiding is in the menu and tray.
  if (hideHotkey.trim()) {
    const hideOk = registerHotkey(register, hideHotkey, () => setHidden(!hidden))
    if (!hideOk) failed.push(`숨기기 ${hideHotkey}`)
  }
  if (failed.length) {
    console.error(`[haru] failed to register hotkeys: ${failed.join(', ')}`)
    notify(bubble(`단축키를 등록하지 못했어요: ${failed.join(', ')}`))
  }
}

/** Whether a process still runs (EPERM: it does, but belongs to someone else). */
function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** Bubble text for a store whose file could not be read, or null when it loaded fine. */
function storeWarning(store: JsonStore<object>): string | null {
  if (!store.loadError) return null
  const name = path.basename(store.file)
  return store.backupPath
    ? `${name}을 읽지 못해 기본값을 쓰고 있어요 (원본은 ${path.basename(store.backupPath)}로 보관)`
    : `${name}을 읽지 못해 기본값을 쓰고 있어요 (원본은 그대로 두고 저장하지 않아요)`
}

/** Tray with 종료 always; the other items only once startup got far enough to use them. */
function createTray(): Tray {
  const t = new Tray(icon)
  t.setToolTip('Haru')
  t.setContextMenu(buildTrayMenu())
  return t
}

type TrayMenu = { tray: TrayItems; state: MenuState; actions: MenuActions }

/** Rebuilt on every change (wake status, game mode, size, …) so the checkboxes follow. */
function buildTrayMenu(m?: TrayMenu): Menu {
  return Menu.buildFromTemplate(
    m ? trayTemplate(m.tray, m.state, m.actions) : [{ label: '종료', click: () => app.quit() }]
  )
}

// A second copy would fight over the hotkey and start a second Python/Whisper process.
// whenReady is only hooked up when this copy holds the lock: app.quit() alone does not stop it.
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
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
}

// Haru lives in the tray; closing the overlay must not quit the app.
app.on('window-all-closed', () => {})

const QUIT_TIMEOUT_MS = 5_000
let cleanup: 'pending' | 'running' | 'done' = 'pending'
app.on('before-quit', (e) => {
  if (cleanup === 'done') return
  e.preventDefault()
  if (cleanup === 'running') return
  cleanup = 'running'
  quitting = true
  if (recentTimer) clearTimeout(recentTimer)
  if (gameBarTimer) clearInterval(gameBarTimer)
  scheduler?.stop()
  google?.stop()
  agentRunner?.dispose() // its whole process tree, no result card
  // A hung taskkill must not keep Haru from quitting.
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      console.error('[haru] stopping dev servers timed out; quitting anyway')
      resolve()
    }, QUIT_TIMEOUT_MS)
  })
  const stopped = Promise.race([Promise.all([servers?.stopAll(), tasks?.stopAll(), integrations?.stopAll()]), timeout])
  voiceSession?.dismiss('quit')
  void stopped.finally(() => {
    clearTimeout(timer)
    voice?.dispose()
    desktopHost?.dispose()
    void notifyServer?.close()
    cleanup = 'done'
    app.quit()
  })
})

app.on('will-quit', () => globalShortcut.unregisterAll())
