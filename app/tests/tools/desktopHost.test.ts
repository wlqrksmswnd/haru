import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DesktopHost, hostArgs, type HostChild, type HostSpawner } from '../../src/main/tools/desktopHost'
import { classifyCommand } from '../../src/main/safety/policy'
import { HOST_SCRIPT } from '../../src/main/tools/desktopNative'

type Fake = HostChild & { written: string[]; emit(l: string): void; exit(code: number | null): void; killed: boolean }

function fakeSpawner(): { spawn: HostSpawner; spawned: { file: string; args: string[] }[]; children: Fake[] } {
  const spawned: { file: string; args: string[] }[] = []
  const children: Fake[] = []
  const spawn: HostSpawner = (file, args) => {
    spawned.push({ file, args })
    const lineCbs: ((l: string) => void)[] = []
    const exitCbs: ((c: number | null) => void)[] = []
    const child: Fake = {
      pid: 1000 + children.length,
      written: [],
      killed: false,
      write: (l) => void child.written.push(l),
      onLine: (cb) => void lineCbs.push(cb),
      onExit: (cb) => void exitCbs.push(cb),
      kill: () => {
        child.killed = true
        exitCbs.forEach((cb) => cb(null))
      },
      emit: (l) => lineCbs.forEach((cb) => cb(l)),
      exit: (c) => exitCbs.forEach((cb) => cb(c))
    }
    children.push(child)
    return child
  }
  return { spawn, spawned, children }
}

describe('DesktopHost', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('writes one JSON line per request and resolves by id', async () => {
    const f = fakeSpawner()
    const host = new DesktopHost(f.spawn, { scriptPath: 'C:\\x\\desktop-host.ps1' })
    const a = host.request({ op: 'close', hwnd: 42 })
    const b = host.request({ op: 'volume' })
    expect(f.children[0].written).toEqual([
      '{"id":1,"op":"close","hwnd":42}',
      '{"id":2,"op":"volume"}'
    ])
    f.children[0].emit('{"id":2,"ok":true,"level":40,"muted":false}')
    f.children[0].emit('{"id":1,"ok":true}')
    await expect(a).resolves.toEqual({ ok: true })
    await expect(b).resolves.toEqual({ ok: true, level: 40, muted: false })
  })

  it('spawns lazily and only once', async () => {
    const f = fakeSpawner()
    const host = new DesktopHost(f.spawn, { scriptPath: 'C:\\x\\h.ps1' })
    expect(f.spawned).toHaveLength(0)
    host.start()
    host.start()
    void host.request({ op: 'volume' })
    void host.request({ op: 'volume' })
    expect(f.spawned).toHaveLength(1)
    expect(f.spawned[0]).toEqual({
      file: 'powershell.exe',
      args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', 'C:\\x\\h.ps1']
    })
    expect(host.pid()).toBe(1000)
  })

  it('is not a blocked command for the guard', () => {
    expect(classifyCommand('powershell.exe', hostArgs('C:\\x\\h.ps1')).class).not.toBe('block')
  })

  it('times out after 5 seconds, kills the helper and starts a new one next time', async () => {
    const f = fakeSpawner()
    const host = new DesktopHost(f.spawn, { scriptPath: 'h.ps1' })
    const r = host.request({ op: 'volume' })
    vi.advanceTimersByTime(5_000)
    await expect(r).resolves.toEqual({ ok: false, error: 'timeout' })
    expect(f.children[0].killed).toBe(true)
    void host.request({ op: 'volume' })
    expect(f.spawned).toHaveLength(2)
  })

  // Review: a killed helper reports its exit later; that must not fail the new helper's request.
  it('a late exit of the old helper leaves the new helper\'s requests alone', async () => {
    const f = fakeSpawner()
    const host = new DesktopHost(f.spawn, { scriptPath: 'h.ps1' })
    const a = host.request({ op: 'volume' })
    vi.advanceTimersByTime(5_000)
    await expect(a).resolves.toEqual({ ok: false, error: 'timeout' })
    const b = host.request({ op: 'volume' })
    f.children[0].exit(1) // the old one's exit arrives now
    f.children[1].emit('{"id":2,"ok":true,"level":40,"muted":false}')
    await expect(b).resolves.toEqual({ ok: true, level: 40, muted: false })
    expect(host.pid()).toBe(1001)
  })

  it('fails waiting requests when the helper exits', async () => {
    const f = fakeSpawner()
    const host = new DesktopHost(f.spawn, { scriptPath: 'h.ps1' })
    const a = host.request({ op: 'volume' })
    const b = host.request({ op: 'key', vk: 0xb3 })
    f.children[0].exit(1)
    await expect(a).resolves.toEqual({ ok: false, error: 'exited' })
    await expect(b).resolves.toEqual({ ok: false, error: 'exited' })
    expect(host.pid()).toBeNull()
  })

  it('sends a search and returns its rows', async () => {
    const f = fakeSpawner()
    const host = new DesktopHost(f.spawn, { scriptPath: 'h.ps1' })
    const r = host.request({ op: 'search', sql: 'SELECT …' })
    expect(f.children[0].written).toEqual(['{"id":1,"op":"search","sql":"SELECT …"}'])
    const rows = [{ path: 'C:\\a.txt', name: 'a.txt', modified: '2026-12-01T10:00:00Z', kind: 'document' }]
    f.children[0].emit(JSON.stringify({ id: 1, ok: true, rows }))
    await expect(r).resolves.toEqual({ ok: true, rows })
  })

  it('asks whether a window still exists (stage 3.5-4 watching)', async () => {
    const f = fakeSpawner()
    const host = new DesktopHost(f.spawn, { scriptPath: 'h.ps1' })
    const r = host.request({ op: 'exists', hwnd: 7 })
    expect(f.children[0].written).toEqual(['{"id":1,"op":"exists","hwnd":7}'])
    f.children[0].emit(JSON.stringify({ id: 1, ok: true, exists: false }))
    await expect(r).resolves.toEqual({ ok: true, exists: false })
    expect(HOST_SCRIPT).toContain("'exists' { $out.exists = [HaruNative]::Exists([long]$r.hwnd) }")
  })

  it('reads the text of a window (OCR, stage 3.5-4)', async () => {
    const f = fakeSpawner()
    const host = new DesktopHost(f.spawn, { scriptPath: 'h.ps1' })
    const r = host.request({ op: 'ocr', hwnd: 5 })
    expect(f.children[0].written).toEqual(['{"id":1,"op":"ocr","hwnd":5}'])
    f.children[0].emit(JSON.stringify({ id: 1, ok: true, text: '배송 완료' }))
    await expect(r).resolves.toEqual({ ok: true, text: '배송 완료' })
    expect(HOST_SCRIPT).toContain("'ocr' {")
    expect(HOST_SCRIPT).toContain('TryCreateFromUserProfileLanguages')
  })

  it('passes front/focusInfo/uiaList replies through', async () => {
    const f = fakeSpawner()
    const host = new DesktopHost(f.spawn, { scriptPath: 'h.ps1' })
    const a = host.request({ op: 'front' })
    const b = host.request({ op: 'focusInfo', hwnd: 9 })
    const c = host.request({ op: 'uiaList', hwnd: 9 })
    const d = host.request({ op: 'typeText', hwnd: 9, text: '좋아, 7시에 봐' })
    const e = host.request({ op: 'chord', hwnd: 9, keys: 'ctrl+k' })
    const g = host.request({ op: 'uiaPress', hwnd: 9, id: '42.1.7', action: 'on' })
    const h = host.request({ op: 'uiaDump', hwnd: 9, depth: 12 })
    expect(f.children[0].written).toEqual([
      '{"id":1,"op":"front"}',
      '{"id":2,"op":"focusInfo","hwnd":9}',
      '{"id":3,"op":"uiaList","hwnd":9}',
      '{"id":4,"op":"typeText","hwnd":9,"text":"좋아, 7시에 봐"}',
      '{"id":5,"op":"chord","hwnd":9,"keys":"ctrl+k"}',
      // the element id goes as "element": "id" is the request's own
      '{"id":6,"op":"uiaPress","hwnd":9,"element":"42.1.7","action":"on"}',
      '{"id":7,"op":"uiaDump","hwnd":9,"depth":12}'
    ])
    const front = { hwnd: 9, pid: 300, exe: 'KakaoTalk.exe', title: '민수', className: 'EVA_Window', elevated: false }
    const focus = { kind: 'edit', name: '메시지 입력', className: 'RICHEDIT50W', topHwnd: 9 }
    const controls = [{ id: '42.1.7', name: 'Shuffle', type: 'ToggleButton', toggle: 'off' }]
    f.children[0].emit(JSON.stringify({ id: 1, ok: true, front }))
    f.children[0].emit(JSON.stringify({ id: 2, ok: true, focus }))
    f.children[0].emit(JSON.stringify({ id: 3, ok: true, controls }))
    f.children[0].emit(JSON.stringify({ id: 4, ok: false, error: 'not front' }))
    f.children[0].emit(JSON.stringify({ id: 5, ok: true }))
    f.children[0].emit(JSON.stringify({ id: 6, ok: true, toggle: 'on' }))
    f.children[0].emit(JSON.stringify({ id: 7, ok: true, dump: 'Window "x" (Chrome_WidgetWin_1)' }))
    await expect(a).resolves.toEqual({ ok: true, front })
    await expect(b).resolves.toEqual({ ok: true, focus })
    await expect(c).resolves.toEqual({ ok: true, controls })
    await expect(d).resolves.toEqual({ ok: false, error: 'not front' })
    await expect(e).resolves.toEqual({ ok: true })
    await expect(g).resolves.toEqual({ ok: true, toggle: 'on' })
    await expect(h).resolves.toEqual({ ok: true, dump: 'Window "x" (Chrome_WidgetWin_1)' })
  })

  // Review focus 2: the first of two layers that keep a line break (= Enter = send) out.
  it('refuses typeText with a line break without starting or writing to the helper', async () => {
    const f = fakeSpawner()
    const host = new DesktopHost(f.spawn, { scriptPath: 'h.ps1' })
    await expect(host.request({ op: 'typeText', hwnd: 9, text: '좋아\n7시에 봐' })).resolves.toEqual({
      ok: false,
      error: 'newline'
    })
    await expect(host.request({ op: 'typeText', hwnd: 9, text: '좋아\r' })).resolves.toEqual({
      ok: false,
      error: 'newline'
    })
    expect(f.spawned).toHaveLength(0)
  })

  // Review fix 1: an IME that cannot be put back must not be typed over silently.
  it('passes the helper\'s ime error through and the helper refuses on a failed IME commit', async () => {
    const f = fakeSpawner()
    const host = new DesktopHost(f.spawn, { scriptPath: 'h.ps1' })
    const r = host.request({ op: 'typeText', hwnd: 9, text: '좋아' })
    f.children[0].emit(JSON.stringify({ id: 1, ok: false, error: 'ime' }))
    await expect(r).resolves.toEqual({ ok: false, error: 'ime' })
    expect(HOST_SCRIPT).toContain('static bool CommitComposition(IntPtr h)')
    expect(HOST_SCRIPT).toContain('if (!CommitComposition(h)) throw new Exception("ime");')
  })

  // Review fix 2: "on"/"off" on a control without a toggle must not press it.
  it('the helper does not press a control without a toggle for on/off', () => {
    expect(HOST_SCRIPT).toContain(
      'if (action == "on" || action == "off") {\n      if (!e.TryGetCurrentPattern(TogglePattern.Pattern, out p)) throw new Exception("no pattern");'
    )
  })

  it('the helper has the new ops and its own newline and front checks', () => {
    for (const op of ['front', 'focusInfo', 'typeText', 'chord', 'uiaList', 'uiaPress', 'uiaDump'])
      expect(HOST_SCRIPT).toContain(`'${op}' {`)
    expect(HOST_SCRIPT).toContain('$out.front = ')
    expect(HOST_SCRIPT).toContain('throw new Exception("newline")')
    expect(HOST_SCRIPT).toContain('throw new Exception("not front")')
    expect(HOST_SCRIPT).toContain('UIAutomationClient')
  })

  // Hand check: a JS string turned the script's '\' into ', so paths lost every backslash.
  it('the helper script maps search URLs to Windows paths with backslashes, in ASCII only', () => {
    expect(HOST_SCRIPT).toContain("-replace '/', [string][char]92")
    expect(/[^\x00-\x7f]/.test(HOST_SCRIPT)).toBe(false)
  })

  it('reports a failed spawn as exited', async () => {
    const host = new DesktopHost(
      () => ({ pid: undefined, write: () => {}, onLine: () => {}, onExit: (cb) => cb(null), kill: () => {} }),
      { scriptPath: 'h.ps1' }
    )
    await expect(host.request({ op: 'volume' })).resolves.toEqual({ ok: false, error: 'exited' })
  })

  it('ignores lines that are not replies', async () => {
    const f = fakeSpawner()
    const host = new DesktopHost(f.spawn, { scriptPath: 'h.ps1' })
    const r = host.request({ op: 'volume' })
    f.children[0].emit('WARNING: something')
    f.children[0].emit('{"id":1,"ok":false,"error":"no window"}')
    await expect(r).resolves.toEqual({ ok: false, error: 'no window' })
  })

  it('refuses after dispose without spawning, and kills the helper', async () => {
    const f = fakeSpawner()
    const host = new DesktopHost(f.spawn, { scriptPath: 'h.ps1' })
    host.start()
    host.dispose()
    expect(f.children[0].killed).toBe(true)
    await expect(host.request({ op: 'volume' })).resolves.toEqual({ ok: false, error: 'disposed' })
    expect(f.spawned).toHaveLength(1)
  })
})
