import { expect, test, vi } from 'vitest'
import { Watchers, type WatchDeps } from '../../src/main/watch/watchers'
import { HOLD_MS, type Presentation } from '../../src/main/commands/types'

function setup(over: Partial<WatchDeps> = {}) {
  const clock = { t: 0 }
  const shown: Presentation[] = []
  const deps: WatchDeps = {
    now: () => clock.t,
    listDownloads: vi.fn(async () => []),
    windowExists: vi.fn(async () => true),
    readText: vi.fn(async () => ''),
    notify: (p) => shown.push(p),
    reveal: vi.fn(),
    ...over
  }
  return { w: new Watchers(deps), deps, clock, shown }
}
const win = { hwnd: 7, title: '설치 마법사', pid: 70 }

test('download: ends after two checks with nothing being received; the bubble reveals the new file', async () => {
  const lists = [['old.pdf', 'a.zip.crdownload'], ['old.pdf', 'a.zip.crdownload'], ['old.pdf', 'a.zip'], ['old.pdf', 'a.zip']]
  const { w, shown, deps } = setup({ listDownloads: vi.fn(async () => lists.shift() ?? ['old.pdf', 'a.zip']) })
  expect(await w.add({ kind: 'download' }, null)).toBe('다운로드가 끝나면 알려 드릴게요')
  await w.tick()
  expect(shown).toEqual([])
  await w.tick()
  expect(shown).toEqual([])
  await w.tick()
  expect(shown).toEqual([{ kind: 'bubble', text: '다운로드 끝났어요: a.zip', holdMs: HOLD_MS, onClick: 'watch:0' }])
  expect(w.list()).toEqual([])
  w.act(0)
  expect(deps.reveal).toHaveBeenCalledWith('a.zip')
})

test('download: nothing being received at the start', async () => {
  const { w } = setup({ listDownloads: vi.fn(async () => ['old.pdf']) })
  expect(await w.add({ kind: 'download' }, null)).toBe('지금 받는 파일이 없어요')
  expect(w.list()).toEqual([])
})

test('window closed: says so; a task says it seems done', async () => {
  let open = true
  const { w, shown } = setup({ windowExists: vi.fn(async () => open) })
  expect(await w.add({ kind: 'windowClosed', reason: 'window' }, win)).toBe("'설치 마법사' 창이 닫히면 알려 드릴게요")
  expect(await w.add({ kind: 'windowClosed', reason: 'task' }, { ...win, hwnd: 8 })).toBe(
    "'설치 마법사' 창이 닫히면 끝난 걸로 볼게요"
  )
  await w.tick()
  expect(shown).toEqual([])
  open = false
  await w.tick()
  expect(shown.map((p) => (p.kind === 'bubble' ? p.text : ''))).toEqual([
    "'설치 마법사' 창이 닫혔어요",
    "'설치 마법사' 끝난 것 같아요(창이 닫혔어요)"
  ])
})

test('3 hours, at most 5, stop one or all, list', async () => {
  const { w, shown, clock } = setup()
  for (let i = 0; i < 5; i++) await w.add({ kind: 'windowClosed', reason: 'window' }, { ...win, hwnd: i })
  expect(await w.add({ kind: 'windowClosed', reason: 'window' }, win)).toBe('지켜보는 게 5개라 더 못 해요')
  clock.t = 60_000
  expect(w.list()[0]).toEqual({ label: "'설치 마법사' 창", since: 0 })
  expect(w.stop(1)).toBe(1)
  expect(w.list().length).toBe(4)
  clock.t = 3 * 3_600_000
  await w.tick()
  expect(shown.at(-1)).toEqual({ kind: 'bubble', text: "'설치 마법사' 창 그만 볼게요(3시간)", holdMs: HOLD_MS })
  expect(w.list()).toEqual([])
  await w.add({ kind: 'windowClosed', reason: 'window' }, win)
  await w.add({ kind: 'windowClosed', reason: 'window' }, win)
  expect(w.stop(null)).toBe(2)
  expect(w.stop(null)).toBe(0)
})

test('nothing watched: a tick does no work', async () => {
  const { w, deps } = setup()
  await w.tick()
  expect(deps.listDownloads).not.toHaveBeenCalled()
  expect(deps.windowExists).not.toHaveBeenCalled()
})
