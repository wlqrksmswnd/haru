import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  MAX_ATTACH_BYTES,
  safeFileName,
  saveAttachments,
  uniquePath
} from '../../src/main/google/attachments'

describe('safeFileName', () => {
  it.each([
    ['..\\..\\evil.exe', 'evil.exe'],
    ['../../etc/passwd', 'passwd'],
    ['a:b*?.txt', 'a_b__.txt'],
    ['CON.txt', '_CON.txt'],
    ['lpt1', '_lpt1'],
    ['  . ', 'attachment'],
    ['', 'attachment'],
    ['tab\there.pdf', 'tab_here.pdf'],
    ['보고서 최종.pdf', '보고서 최종.pdf'],
    ['name.pdf. ', 'name.pdf']
  ])('%j → %j', (input, out) => {
    expect(safeFileName(input)).toBe(out)
  })
})

describe('uniquePath', () => {
  it('adds (1), (2) instead of overwriting', () => {
    const taken = new Set([path.join('D', 'a.pdf'), path.join('D', 'a (1).pdf')])
    expect(uniquePath('D', 'a.pdf', (p) => taken.has(p))).toBe(path.join('D', 'a (2).pdf'))
    expect(uniquePath('D', 'b', (p) => taken.has(p))).toBe(path.join('D', 'b'))
  })
})

describe('saveAttachments', () => {
  it('writes every file inside the folder and skips past 25MB', async () => {
    const written = new Map<string, Buffer>()
    const gmail = {
      full: async () => ({
        text: '',
        attachments: [
          { filename: '..\\x.pdf', attachmentId: 'a1', size: 10 },
          { filename: 'x.pdf', attachmentId: 'a2', size: 10 },
          { filename: 'big.zip', attachmentId: 'a3', size: MAX_ATTACH_BYTES }
        ]
      }),
      attachment: async (_m: string, id: string) => Buffer.from(id)
    }
    const r = await saveAttachments(gmail, 'm', 'D', {
      exists: (p) => written.has(p),
      write: (p, b) => void written.set(p, b)
    })
    expect(r).toEqual({ saved: [path.join('D', 'x.pdf'), path.join('D', 'x (1).pdf')], skipped: 1 })
    expect(written.get(path.join('D', 'x (1).pdf'))?.toString()).toBe('a2')
    for (const p of written.keys()) expect(path.dirname(p)).toBe('D')
  })
})
