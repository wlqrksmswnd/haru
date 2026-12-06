import { describe, expect, test, vi } from 'vitest'
import { createFileTools, type FileDeps } from '../../src/main/tools/files'
import type { HostReply, HostRequest } from '../../src/main/tools/desktopHost'
import type { Presentation, ToolOutcome } from '../../src/main/commands/types'

const HOME = 'C:\\Users\\me'
const DOCS = 'C:\\Users\\me\\Documents'
const row = (name: string, folder = DOCS, modified = '2026-12-01T10:00:00Z', kind = 'document') => ({
  path: `${folder}\\${name}`,
  name,
  modified,
  kind
})

function setup(replies: HostReply[] = [], over: Partial<FileDeps> = {}) {
  const requests: HostRequest[] = []
  const deps: FileDeps = {
    host: {
      request: vi.fn(async (r: HostRequest) => {
        requests.push(r)
        return replies.shift() ?? { ok: false, error: 'exited' }
      })
    },
    home: HOME,
    knownPath: (f) => `${HOME}\\${f}`,
    projectPath: vi.fn(async () => null),
    openPath: vi.fn(async () => ''),
    reveal: vi.fn(),
    exists: vi.fn(() => true),
    isDir: vi.fn(() => false),
    recentDir: 'C:\\Recent',
    listRecent: vi.fn(async () => []),
    now: () => Date.parse('2026-12-07T10:00:00Z'),
    ...over
  }
  return { deps, requests, files: createFileTools(deps) }
}

const card = (o: ToolOutcome): Extract<Presentation, { kind: 'card' }> => {
  if (!('confirm' in o) || o.confirm.prompt.kind !== 'card') throw new Error('no card')
  return o.confirm.prompt
}
const text = (p: Presentation | ToolOutcome): string => {
  const q = 'present' in p ? p.present : 'kind' in p ? p : null
  if (!q || q.kind !== 'bubble') throw new Error('no bubble')
  return q.text
}

describe('find', () => {
  test('one search, a card with open and folder buttons', async () => {
    const { files, requests, deps } = setup([
      { ok: true, rows: [row('도쿄 여행.txt'), row('도쿄.md', 'C:\\Users\\me\\Desktop', '2025-03-04T10:00:00Z')] }
    ])
    const o = await files.find({ words: ['도쿄'], kind: 'any' })
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({ op: 'search' })
    const c = card(o)
    expect(c.title).toBe("'도쿄' 파일 2개")
    expect(c.rows[0]).toEqual({ label: '1', value: '도쿄 여행.txt — Documents · 12/1' })
    expect(c.rows[1]).toEqual({ label: '2', value: '도쿄.md — Desktop · 2025/3/4' })
    expect(c.actions).toEqual([
      { id: 'pick:0', label: '1번 열기' },
      { id: 'reveal:0', label: '1번 폴더' },
      { id: 'pick:1', label: '2번 열기' },
      { id: 'reveal:1', label: '2번 폴더' }
    ])
    if (!('confirm' in o)) throw new Error()
    expect(text(await o.confirm.choices![0]())).toBe('도쿄 여행.txt 열었어요')
    expect(deps.openPath).toHaveBeenCalledWith(`${DOCS}\\도쿄 여행.txt`)
    o.confirm.reveal![1]()
    expect(deps.reveal).toHaveBeenCalledWith('C:\\Users\\me\\Desktop\\도쿄.md')
  })

  test('nothing found is a miss, so the AI may try other words', async () => {
    const { files } = setup([{ ok: true, rows: [] }])
    const o = await files.find({ words: ['도쿄'], kind: 'any' })
    expect(o).toEqual({ present: { kind: 'bubble', text: "'도쿄' 파일을 못 찾았어요" }, miss: true })
  })

  test('seven found: five rows', async () => {
    const rows = Array.from({ length: 7 }, (_, i) => row(`a${i}.txt`))
    const c = card(await setup([{ ok: true, rows }]).files.find({ words: ['a'], kind: 'any' }))
    expect(c.rows).toHaveLength(5)
    expect(c.title).toBe("'a' 파일 7개 중 5개")
  })

  test('a kind alone lists the newest first', async () => {
    const rows = [row('old.jpg', DOCS, '2026-01-01T00:00:00Z', 'picture'), row('new.jpg', DOCS, '2026-12-01T00:00:00Z', 'picture')]
    const c = card(await setup([{ ok: true, rows }]).files.find({ words: [], kind: 'picture' }))
    expect(c.title).toBe('사진 2개')
    expect(c.rows[0].value).toMatch(/^new\.jpg/)
  })

  test('index errors', async () => {
    expect(text(await setup([{ ok: false, error: 'no index' }]).files.find({ words: ['a'], kind: 'any' }))).toBe(
      'Windows 검색 색인을 쓸 수 없어요'
    )
    expect(text(await setup([{ ok: false, error: 'timeout' }]).files.find({ words: ['a'], kind: 'any' }))).toBe(
      '파일을 찾지 못했어요'
    )
    expect(text(await setup([]).files.find({ words: ["'"], kind: 'any' }))).toBe('무엇을 찾을지 말해 주세요')
  })

  test('a runnable file is only shown in its folder', async () => {
    for (const name of ['setup.exe', 'run.ps1', 'x.lnk']) {
      const { files, deps } = setup([{ ok: true, rows: [row(name)] }])
      const o = await files.find({ words: ['x'], kind: 'any' })
      if (!('confirm' in o)) throw new Error()
      expect(text(await o.confirm.choices![0]())).toBe('실행 파일이라 폴더만 보여 드려요')
      expect(deps.openPath).not.toHaveBeenCalled()
      expect(deps.reveal).toHaveBeenCalledWith(`${DOCS}\\${name}`)
    }
  })

  test('a file gone by the time it is picked', async () => {
    const { files, deps } = setup([{ ok: true, rows: [row('a.txt')] }], { exists: () => false })
    const o = await files.find({ words: ['a'], kind: 'any' })
    if (!('confirm' in o)) throw new Error()
    expect(text(await o.confirm.choices![0]())).toBe('그 파일이 없어졌어요')
    expect(deps.openPath).not.toHaveBeenCalled()
  })

  test('an open error is said', async () => {
    const { files } = setup([{ ok: true, rows: [row('a.txt')] }], { openPath: async () => 'no app' })
    const o = await files.find({ words: ['a'], kind: 'any' })
    if (!('confirm' in o)) throw new Error()
    expect(text(await o.confirm.choices![0]())).toBe('열지 못했어요: no app')
  })
})

describe('find by name when the index has nothing (this PC indexes no user folders)', () => {
  type Entry = { name: string; isDir: boolean }
  const tree: Record<string, Entry[]> = {
    'C:\\Users\\me\\Documents': [
      { name: '도쿄 여행 메모.txt', isDir: false },
      { name: '도쿄 여행.txt', isDir: false },
      { name: 'node_modules', isDir: true },
      { name: '여행', isDir: true }
    ],
    'C:\\Users\\me\\Documents\\여행': [{ name: '도쿄.jpg', isDir: false }],
    'C:\\Users\\me\\Documents\\node_modules': [{ name: '도쿄.js', isDir: false }]
  }
  const times: Record<string, number> = {
    'C:\\Users\\me\\Documents\\도쿄 여행 메모.txt': 2,
    'C:\\Users\\me\\Documents\\도쿄 여행.txt': 1,
    'C:\\Users\\me\\Documents\\여행\\도쿄.jpg': 3
  }
  const readDir = vi.fn(async (d: string) => tree[d] ?? [])
  const mtime = vi.fn(async (p: string) => times[p] ?? 0)
  const walk = { readDir, mtime, walkRoots: [DOCS] }

  test('names that hold every word, newest first, skipping node_modules; only matches are statted', async () => {
    mtime.mockClear()
    const raw = await setup([{ ok: true, rows: [] }], walk).files.find({ words: ['도쿄'], kind: 'any' }); const c = card(raw)
    expect(c.rows.map((r) => r.value.split(' — ')[0])).toEqual(['도쿄.jpg', '도쿄 여행 메모.txt', '도쿄 여행.txt'])
    expect(mtime).toHaveBeenCalledTimes(3)
  })

  test('also when there is no index, and by kind', async () => {
    const c = card(await setup([{ ok: false, error: 'no index' }], walk).files.find({ words: ['도쿄'], kind: 'picture' }))
    expect(c.rows.map((r) => r.value.split(' — ')[0])).toEqual(['도쿄.jpg'])
  })

  // Review: "도쿄 여행 메모 찾아줘" missed "도쿄 여행.txt" entirely
  test('every word first; if none has all, names missing one word', async () => {
    const all = card(await setup([{ ok: true, rows: [] }], walk).files.find({ words: ['도쿄', '여행', '메모'], kind: 'any' }))
    expect(all.rows.map((r) => r.value.split(' — ')[0])).toEqual(['도쿄 여행 메모.txt'])
    const most = card(await setup([{ ok: true, rows: [] }], walk).files.find({ words: ['도쿄', '여행', '계획'], kind: 'any' }))
    expect(most.rows.map((r) => r.value.split(' — ')[0])).toEqual(['도쿄 여행 메모.txt', '도쿄 여행.txt'])
  })

  test('nothing by name either: a miss', async () => {
    const o = await setup([{ ok: true, rows: [] }], walk).files.find({ words: ['런던'], kind: 'any' })
    expect(o).toMatchObject({ miss: true })
  })

  test('stops after the entry limit, inside a big folder too', async () => {
    const many: Entry[] = Array.from({ length: 6000 }, (_, i) => ({ name: `f${i}.txt`, isDir: false }))
    const big = vi.fn(async () => many)
    const o = await setup([{ ok: true, rows: [] }], { readDir: big, mtime, walkRoots: [DOCS, 'C:\\B'] }).files.find({
      words: ['f5999'],
      kind: 'any'
    })
    expect(big).toHaveBeenCalledTimes(1)
    expect(o).toMatchObject({ miss: true })
  })

  test('stops on time inside a folder', async () => {
    let t = 0
    const many: Entry[] = Array.from({ length: 100 }, (_, i) => ({ name: `g${i}.txt`, isDir: false }))
    const o = await setup([{ ok: true, rows: [] }], {
      readDir: async () => many,
      mtime: async () => 1,
      walkRoots: [DOCS],
      now: () => (t += 100) // 100 ms per look at the clock
    }).files.find({ words: ['g99'], kind: 'any' })
    expect(o).toMatchObject({ miss: true })
  })
})

describe('openFolder', () => {
  test('a known folder', async () => {
    const { files, deps } = setup()
    expect(await files.openFolder('downloads', '다운로드')).toEqual({
      present: { kind: 'bubble', text: '다운로드 폴더를 열었어요' },
      ok: true
    })
    expect(deps.openPath).toHaveBeenCalledWith(`${HOME}\\downloads`)
  })

  test("a project's folder, else a folder search", async () => {
    const p = setup([], { projectPath: async () => 'C:\\p\\Haru' })
    expect(await p.files.openFolder(null, 'Haru')).toMatchObject({ ok: true })
    expect(p.deps.openPath).toHaveBeenCalledWith('C:\\p\\Haru')

    const s = setup([{ ok: true, rows: [row('보고서', DOCS, '', 'folder')] }])
    const o = await s.files.openFolder(null, '보고서')
    expect(s.requests[0]).toMatchObject({ op: 'search' })
    expect((s.requests[0] as { sql: string }).sql).toContain("System.Kind = 'folder'")
    expect(card(o).rows[0].value).toBe('보고서 — Documents')

    expect(await setup([{ ok: true, rows: [] }]).files.openFolder(null, '없는것')).toEqual({
      present: { kind: 'bubble', text: "'없는것' 폴더를 못 찾았어요" },
      miss: true
    })
  })
})

describe('recent', () => {
  test('shortcut targets that still exist, files only, newest first, at most 8', async () => {
    const lnks = Array.from({ length: 12 }, (_, i) => ({ path: `C:\\Recent\\f${i}.lnk`, mtime: i }))
    const replies: HostReply[] = lnks
      .slice()
      .reverse()
      .map((l, i) => ({ ok: true, target: i === 0 ? '' : i === 1 ? 'C:\\dir' : `C:\\files\\f${11 - i}.txt` }))
    const { files } = setup(replies, {
      listRecent: async () => [...lnks, { path: 'C:\\Recent\\x.txt', mtime: 99 }],
      isDir: (p) => p === 'C:\\dir'
    })
    const c = card(await files.recent())
    expect(c.title).toBe('최근 파일')
    expect(c.rows).toHaveLength(8)
    expect(c.rows[0].value).toMatch(/^f9\.txt — files/)
  })

  test('none', async () => {
    expect(text(await setup().files.recent())).toBe('최근 파일이 없어요')
  })
})
