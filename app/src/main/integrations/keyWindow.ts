import type { IntegrationKeys } from './keyStore'

/** The little the key window needs from a BrowserWindow (so tests need no Electron). */
export type KeyWin = {
  /** Identity of its webContents: only IPC from it is answered. */
  webContents: unknown
  focus(): void
  isDestroyed(): boolean
  onClosed(cb: () => void): void
}

export type KeyIpc = {
  handle(channel: string, fn: (event: unknown, arg?: unknown) => unknown): void
  removeHandler(channel: string): void
}

export type KeyWindowDeps = {
  /** Integrations that use `{key}` (usesKey): the only ones the window lists. */
  names: () => { name: string; label: string }[]
  keys: IntegrationKeys
  /** After a key was saved or removed: that integration is started again. */
  onChanged: (name: string) => void
  /** 400x220 normal window (focusable, unlike the overlay) showing keys.html with the preload. */
  createWindow: () => KeyWin
  ipc: KeyIpc
}

export type KeyListItem = { name: string; label: string; hasKey: boolean }
export type KeyReply = { ok: true } | { ok: false; error: string }

export const KEY_WINDOW = { width: 400, height: 220 }

const asObject = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : {}

/**
 * The tray's "연동 키 넣기" window. Key values go from the window into the key store and never
 * back: `haru:keys:list` answers name, label and whether a key exists.
 */
export function createKeyWindow(deps: KeyWindowDeps): { open: () => void } {
  let win: KeyWin | null = null
  /** The overlay loads the same preload: only the key window itself may call these. */
  const own = (e: unknown): boolean =>
    win !== null && !win.isDestroyed() && asObject(e).sender === win.webContents

  const listed = (name: unknown): name is string =>
    typeof name === 'string' && deps.names().some((n) => n.name === name)

  const hasKey = (name: string): boolean => {
    try {
      return deps.keys.get(name) !== null
    } catch {
      return false
    }
  }

  const guarded = (name: string, run: () => void): KeyReply => {
    try {
      run()
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : '저장하지 못했어요' }
    }
    deps.onChanged(name)
    return { ok: true }
  }

  deps.ipc.removeHandler('haru:keys:list')
  deps.ipc.removeHandler('haru:keys:set')
  deps.ipc.removeHandler('haru:keys:remove')
  deps.ipc.handle('haru:keys:list', (e): KeyListItem[] =>
    own(e) ? deps.names().map((n) => ({ name: n.name, label: n.label, hasKey: hasKey(n.name) })) : []
  )
  deps.ipc.handle('haru:keys:set', (e, arg): KeyReply => {
    if (!own(e)) return { ok: false, error: '키 창에서만 쓸 수 있어요' }
    const { name, key } = asObject(arg)
    if (!listed(name)) return { ok: false, error: '키를 넣을 수 없는 연동이에요' }
    const trimmed = typeof key === 'string' ? key.trim() : ''
    if (trimmed === '') return { ok: false, error: '키를 적어 주세요' }
    return guarded(name, () => deps.keys.set(name, trimmed))
  })
  deps.ipc.handle('haru:keys:remove', (e, arg): KeyReply => {
    if (!own(e)) return { ok: false, error: '키 창에서만 쓸 수 있어요' }
    const { name } = asObject(arg)
    if (!listed(name)) return { ok: false, error: '키를 지울 수 없는 연동이에요' }
    return guarded(name, () => deps.keys.remove(name))
  })

  return {
    open: () => {
      if (win && !win.isDestroyed()) return win.focus()
      const w = deps.createWindow()
      win = w
      w.onClosed(() => {
        if (win === w) win = null
      })
    }
  }
}
