import { describe, expect, test } from 'vitest'
import { recycle } from '../../src/main/safety/recycle'
import type { ActionEntry } from '../../src/main/safety/actionLog'

describe('recycle', () => {
  test('each path to the bin; one failing does not stop the rest', async () => {
    const trashed: string[] = []
    const logged: Omit<ActionEntry, 'at'>[] = []
    const trash = async (p: string) => {
      if (p.includes('한글')) throw new Error('in use')
      trashed.push(p)
    }
    const r = await recycle(trash, ['C:\a.txt', 'C:\한글 파일.txt', 'C:\b.txt'], { record: (e) => void logged.push(e) }, 'haru')
    expect(r.done).toEqual(['C:\a.txt', 'C:\b.txt'])
    expect(r.failed).toEqual([{ path: 'C:\한글 파일.txt', error: 'in use' }])
    expect(trashed).toEqual(['C:\a.txt', 'C:\b.txt'])
    expect(logged.map((e) => [e.command, e.result])).toEqual([
      ['recycle C:\a.txt', 'ok'],
      ['recycle C:\한글 파일.txt', 'fail'],
      ['recycle C:\b.txt', 'ok']
    ])
    expect(logged.every((e) => e.class === 'ask' && e.by === 'haru')).toBe(true)
  })
})
