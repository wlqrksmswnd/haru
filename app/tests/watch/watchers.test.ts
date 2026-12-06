import { expect, test, vi } from 'vitest'
import { Watchers, textMatches, type WatchDeps } from '../../src/main/watch/watchers'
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
/** Downloads entries written just now (clock 0). */
const files = (...names: string[]) => names.map((name) => ({ name, modified: 0 }))

test('download: ends after two checks with nothing being received; the bubble reveals the new file', async () => {
  const lists = [['old.pdf', 'a.zip.crdownload'], ['old.pdf', 'a.zip.crdownload'], ['old.pdf', 'a.zip'], ['old.pdf', 'a.zip']]
  const { w, shown, deps } = setup({ listDownloads: vi.fn(async () => files(...(lists.shift() ?? ['old.pdf', 'a.zip']))) })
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

test('download: a partial file left untouched for a long time is not being received', async () => {
  // a Downloads folder with an old "env.download" (2026-12-07 PC check): it must not hold the watch
  const stale = { name: 'env.download', modified: -60 * 60_000 }
  const lists = [
    [stale, ...files('a.zip.crdownload')],
    [stale, ...files('a.zip')],
    [stale, ...files('a.zip')]
  ]
  const { w, shown } = setup({ listDownloads: vi.fn(async () => lists.shift() ?? [stale, ...files('a.zip')]) })
  expect(await w.add({ kind: 'download' }, null)).toBe('다운로드가 끝나면 알려 드릴게요')
  await w.tick()
  await w.tick()
  expect(shown.map((p) => (p.kind === 'bubble' ? p.text : p.kind))).toEqual(['다운로드 끝났어요: a.zip'])
})

test('download: only an old partial file at the start is nothing being received', async () => {
  const { w } = setup({ listDownloads: vi.fn(async () => [{ name: 'env.download', modified: -60 * 60_000 }]) })
  expect(await w.add({ kind: 'download' }, null)).toBe('지금 받는 파일이 없어요')
})

test('download: nothing being received at the start', async () => {
  const { w } = setup({ listDownloads: vi.fn(async () => files('old.pdf')) })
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

const shop = { hwnd: 5, title: '쿠팡 - Chrome', pid: 50 }

test('text: tells when it appears, with the window title; read once per tick', async () => {
  const reads: string[] = ['주문 상세', '주문 상세 배송 중', '주문 상세 … 배송 완료 …']
  const readText = vi.fn(async () => reads.shift() ?? '')
  const { w, shown } = setup({ readText })
  expect(await w.add({ kind: 'text', text: '배송 완료' }, shop)).toBe("'배송 완료' 뜨면 알려 드릴게요")
  expect(readText).toHaveBeenCalledTimes(1)
  await w.tick()
  expect(readText).toHaveBeenCalledTimes(2)
  expect(shown).toEqual([])
  await w.tick()
  expect(shown).toEqual([{ kind: 'bubble', text: "'배송 완료'가 떴어요 — 쿠팡 - Chrome", holdMs: HOLD_MS }])
  expect(w.list()).toEqual([])
})

test('text: minimized is skipped, gone ends, unavailable is never added', async () => {
  const reads: (string | 'minimized' | 'gone')[] = ['', 'minimized', 'gone']
  const { w, shown } = setup({ readText: vi.fn(async () => reads.shift() ?? '') })
  await w.add({ kind: 'text', text: '완료' }, shop)
  await w.tick()
  expect(shown).toEqual([])
  expect(w.list()).toHaveLength(1)
  await w.tick()
  expect(shown).toEqual([{ kind: 'bubble', text: "창이 닫혀서 '완료' 그만 볼게요", holdMs: HOLD_MS }])
  const none = setup({ readText: vi.fn(async () => 'unavailable' as const) })
  expect(await none.w.add({ kind: 'text', text: '완료' }, shop)).toBe('글자 인식을 쓸 수 없어요')
  expect(none.w.list()).toEqual([])
})

test('text already on screen at the start: waits for one more (a terminal\'s earlier "완료")', async () => {
  const reads = ['빌드 완료', '빌드 완료', '', '빌드 완료']
  const { w, shown } = setup({ readText: vi.fn(async () => reads.shift() ?? '') })
  await w.add({ kind: 'text', text: '완료' }, shop)
  await w.tick()
  expect(shown).toEqual([])
  await w.tick() // scrolled away
  expect(shown).toEqual([])
  await w.tick() // a new one
  expect(shown).toHaveLength(1)
})

test('textMatches ignores spaces and case', () => {
  expect(textMatches('배 송  완료', '배송 완료')).toBe(true)
  expect(textMatches('BUILD Done', 'build done')).toBe(true)
  expect(textMatches('완', '완료')).toBe(false)
})
