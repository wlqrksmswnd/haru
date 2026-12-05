import { afterEach, beforeEach, expect, test } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { descriptionsOf, refreshDescriptions } from '../../src/main/context/descriptions'
import type { ProjectSource } from '../../src/main/context/projectInfo'
import { DEFAULT_MEMORY, JsonStore, type Memory } from '../../src/main/store/jsonStore'

let dir: string
let memory: JsonStore<Memory>
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haru-desc-'))
  memory = new JsonStore(path.join(dir, 'memory.json'), DEFAULT_MEMORY)
})
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

const a = { name: 'Path Mix', path: 'C:\\p\\Path Mix' }
const b = { name: 'blog', path: 'C:\\p\\blog' }

function fakes(
  mtimes: Record<string, number>,
  answer: (p: string) => string | null = (p) => `${p} 설명`
) {
  const asked: string[] = []
  const read = (d: string): ProjectSource => ({ readme: [d], mtime: mtimes[d] ?? 0 })
  const describe = async (src: ProjectSource): Promise<string | null> => {
    asked.push(src.readme[0])
    return answer(src.readme[0])
  }
  return { asked, read, describe }
}

test('first run describes every project and saves each', async () => {
  const f = fakes({ [a.path]: 1, [b.path]: 2 })
  expect(await refreshDescriptions([a, b], memory, f.describe, f.read)).toBe(2)
  expect(f.asked).toEqual([a.path, b.path])
  expect(memory.get().projectDescriptions).toEqual({
    [a.path]: { text: `${a.path} 설명`, mtime: 1 },
    [b.path]: { text: `${b.path} 설명`, mtime: 2 }
  })
  // saved to disk
  expect(new JsonStore(memory.file, DEFAULT_MEMORY).get().projectDescriptions[a.path].mtime).toBe(1)
})

test('same mtime is skipped; a changed one is redone', async () => {
  const f = fakes({ [a.path]: 1, [b.path]: 2 })
  await refreshDescriptions([a, b], memory, f.describe, f.read)
  const g = fakes({ [a.path]: 1, [b.path]: 2 })
  expect(await refreshDescriptions([a, b], memory, g.describe, g.read)).toBe(0)
  expect(g.asked).toEqual([])
  const h = fakes({ [a.path]: 1, [b.path]: 3 })
  expect(await refreshDescriptions([a, b], memory, h.describe, h.read)).toBe(1)
  expect(h.asked).toEqual([b.path])
})

test('a null description is saved and not asked again', async () => {
  const f = fakes({ [a.path]: 5 }, () => null)
  expect(await refreshDescriptions([a], memory, f.describe, f.read)).toBe(1)
  expect(memory.get().projectDescriptions[a.path]).toEqual({ text: null, mtime: 5 })
  const g = fakes({ [a.path]: 5 })
  await refreshDescriptions([a], memory, g.describe, g.read)
  expect(g.asked).toEqual([])
})

test('a failed description (undefined) is not saved, and the next project still goes', async () => {
  const f = fakes({ [a.path]: 1, [b.path]: 2 })
  const describe = async (src: ProjectSource) =>
    src.readme[0] === a.path ? undefined : f.describe(src)
  expect(await refreshDescriptions([a, b], memory, describe, f.read)).toBe(1)
  expect(memory.get().projectDescriptions[a.path]).toBeUndefined()
  expect(memory.get().projectDescriptions[b.path]).toEqual({ text: `${b.path} 설명`, mtime: 2 })
  const g = fakes({ [a.path]: 1, [b.path]: 2 })
  await refreshDescriptions([a, b], memory, g.describe, g.read)
  expect(g.asked).toEqual([a.path]) // retried on the next start
})

test('no key after the first call: nothing saved, nothing more asked', async () => {
  const f = fakes({ [a.path]: 1, [b.path]: 2 }, () => null)
  let missing = false
  const describe = async (src: ProjectSource) => {
    const r = await f.describe(src)
    missing = true
    return r
  }
  expect(await refreshDescriptions([a, b], memory, describe, f.read, () => missing)).toBe(0)
  expect(f.asked).toEqual([a.path])
  expect(memory.get().projectDescriptions).toEqual({})
})

test('descriptionsOf: listed projects with text only', () => {
  const m: Memory = {
    ...DEFAULT_MEMORY,
    projectDescriptions: {
      [a.path]: { text: '섞는 웹앱', mtime: 1 },
      [b.path]: { text: null, mtime: 1 },
      'C:\\p\\gone': { text: '사라진 것', mtime: 1 }
    }
  }
  expect(descriptionsOf([a, b], m)).toEqual({ 'Path Mix': '섞는 웹앱' })
})
