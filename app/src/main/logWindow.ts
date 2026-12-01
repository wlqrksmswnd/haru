import { BrowserWindow } from 'electron'
import { join } from 'node:path'
import { is } from '@electron-toolkit/utils'
import type { LogMessage } from './commands/types'
import type { Project } from './context/projects'
import type { DevServerManager } from './tools/devServer'

/**
 * One ordinary, resizable window per project showing its dev-server log live.
 * It is shown without activation so whatever the user was typing in keeps focus.
 */
export class LogWindows {
  private windows = new Map<string, BrowserWindow>()

  constructor(private readonly servers: DevServerManager) {
    servers.onLog((projectPath, e) => {
      const win = this.windows.get(projectPath)
      if (win && !win.isDestroyed()) send(win, e)
    })
  }

  /** Open (or refresh and raise) the project's log window. False when there is no log yet. */
  show(project: Project): boolean {
    const lines = this.servers.logLines(project)
    if (lines === null) return false
    const init: LogMessage = { kind: 'init', title: `${project.name} 로그`, lines }

    const existing = this.windows.get(project.path)
    if (existing && !existing.isDestroyed()) {
      send(existing, init)
      if (existing.isMinimized()) existing.restore()
      existing.showInactive()
      existing.moveTop()
      return true
    }

    const win = new BrowserWindow({
      width: 900,
      height: 560,
      minWidth: 420,
      minHeight: 240,
      title: init.title,
      show: false,
      autoHideMenuBar: true,
      backgroundColor: '#1e1b20',
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        sandbox: false,
        contextIsolation: true,
        nodeIntegration: false
      }
    })
    this.windows.set(project.path, win)
    win.on('closed', () => {
      if (this.windows.get(project.path) === win) this.windows.delete(project.path)
    })
    // Live lines that arrive while loading are covered by sending the latest buffer on load.
    win.webContents.once('did-finish-load', () => {
      send(win, { ...init, lines: this.servers.logLines(project) ?? lines })
      win.showInactive()
    })

    if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
      void win.loadURL(`${process.env['ELECTRON_RENDERER_URL']}/logs.html`)
    } else {
      void win.loadFile(join(__dirname, '../renderer/logs.html'))
    }
    return true
  }
}

function send(win: BrowserWindow, m: LogMessage): void {
  if (win.webContents.isLoading()) return // the did-finish-load init carries these lines
  win.webContents.send('haru:logs', m)
}
