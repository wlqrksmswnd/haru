import { describe, expect, it, vi } from 'vitest'
import { createKeyWindow, type KeyIpc, type KeyWin } from '../../src/main/integrations/keyWindow'
import type { IntegrationKeys } from '../../src/main/integrations/keyStore'

function setup(opts: { names?: { name: string; label: string }[]; keys?: Partial<IntegrationKeys> } = {}) {
  const handlers = new Map<string, (...a: unknown[]) => unknown>()
  const ipc: KeyIpc = {
    handle: (c, fn) => void handlers.set(c, fn),
    removeHandler: (c) => void handlers.delete(c)
  }
  const stored: Record<string, string> = { linear: 'sk-test-SECRET' }
  const keys = {
    get: (n: string) => stored[n] ?? null,
    set: vi.fn((n: string, k: string) => void (stored[n] = k)),
    remove: vi.fn((n: string) => void delete stored[n]),
    ...opts.keys
  } as unknown as IntegrationKeys
  const onChanged = vi.fn()
  const windows: (KeyWin & { closeIt: () => void; focus: ReturnType<typeof vi.fn> })[] = []
  const createWindow = vi.fn(() => {
    let closed: (() => void) | null = null
    const w = {
      webContents: { id: windows.length },
      focus: vi.fn(),
      isDestroyed: () => false,
      onClosed: (cb: () => void) => void (closed = cb),
      closeIt: () => closed?.()
    }
    windows.push(w)
    return w
  })
  const kw = createKeyWindow({
    names: () => opts.names ?? [{ name: 'notion', label: '노션' }, { name: 'linear', label: '리니어' }],
    keys,
    onChanged,
    createWindow,
    ipc
  })
  kw.open()
  const call = (c: string, arg?: unknown, sender: unknown = windows[0].webContents): unknown =>
    handlers.get(c)!({ sender }, arg)
  return { kw, call, keys, onChanged, createWindow, windows, handlers }
}

describe('key window', () => {
  it('opens a window once and focuses it on the second open', () => {
    const s = setup()
    s.kw.open()
    expect(s.createWindow).toHaveBeenCalledTimes(1)
    expect(s.windows[0].focus).toHaveBeenCalledTimes(1)
    s.windows[0].closeIt()
    s.kw.open()
    expect(s.createWindow).toHaveBeenCalledTimes(2)
  })

  it('answers nobody but the key window (the overlay shares the preload)', () => {
    const s = setup()
    const overlay = { id: 'overlay' }
    expect(s.call('haru:keys:list', undefined, overlay)).toEqual([])
    expect(s.call('haru:keys:set', { name: 'notion', key: 'k' }, overlay)).toMatchObject({ ok: false })
    expect(s.call('haru:keys:remove', { name: 'linear' }, overlay)).toMatchObject({ ok: false })
    expect(s.keys.set).not.toHaveBeenCalled()
    expect(s.keys.remove).not.toHaveBeenCalled()
    expect(s.onChanged).not.toHaveBeenCalled()
    s.windows[0].closeIt()
    expect(s.call('haru:keys:list')).toEqual([])
  })

  it('list never carries a key value', () => {
    const s = setup()
    const out = s.call('haru:keys:list')
    expect(out).toEqual([
      { name: 'notion', label: '노션', hasKey: false },
      { name: 'linear', label: '리니어', hasKey: true }
    ])
    expect(JSON.stringify(out)).not.toContain('SECRET')
  })

  it('set stores the key and then tells onChanged which integration', () => {
    const s = setup()
    expect(s.call('haru:keys:set', { name: 'notion', key: ' sk-new ' })).toEqual({ ok: true })
    expect(s.keys.set).toHaveBeenCalledWith('notion', 'sk-new')
    expect(s.onChanged).toHaveBeenCalledWith('notion')
  })

  it('remove deletes the key and tells onChanged', () => {
    const s = setup()
    expect(s.call('haru:keys:remove', { name: 'linear' })).toEqual({ ok: true })
    expect(s.keys.remove).toHaveBeenCalledWith('linear')
    expect(s.onChanged).toHaveBeenCalledWith('linear')
  })

  it('refuses names that are not key integrations and empty keys', () => {
    const s = setup()
    expect(s.call('haru:keys:set', { name: 'evil', key: 'x' })).toMatchObject({ ok: false })
    expect(s.call('haru:keys:set', { name: 'notion', key: '   ' })).toMatchObject({ ok: false })
    expect(s.call('haru:keys:set', 'junk')).toMatchObject({ ok: false })
    expect(s.call('haru:keys:remove', { name: 'evil' })).toMatchObject({ ok: false })
    expect(s.keys.set).not.toHaveBeenCalled()
    expect(s.onChanged).not.toHaveBeenCalled()
  })

  it('shows an unreadable key file to the user instead of throwing, and does not restart', () => {
    const s = setup({
      keys: {
        set: () => {
          throw new Error('저장된 연동 키를 읽지 못했어요')
        }
      }
    })
    expect(s.call('haru:keys:set', { name: 'notion', key: 'k' })).toEqual({
      ok: false,
      error: '저장된 연동 키를 읽지 못했어요'
    })
    expect(s.onChanged).not.toHaveBeenCalled()
  })

  it('list survives a key file that cannot be read', () => {
    const s = setup({
      keys: {
        get: () => {
          throw new Error('boom')
        }
      }
    })
    expect(s.call('haru:keys:list')).toEqual([
      { name: 'notion', label: '노션', hasKey: false },
      { name: 'linear', label: '리니어', hasKey: false }
    ])
  })
})
