import { describe, expect, it } from 'vitest'
import { TokenStore, type Crypt, type FileIo } from '../../src/main/google/tokenStore'

function fakes(available = true): { crypt: Crypt; io: FileIo; files: Map<string, Buffer> } {
  const files = new Map<string, Buffer>()
  return {
    files,
    crypt: {
      available: () => available,
      encrypt: (s) => Buffer.from(`enc:${s}`),
      decrypt: (b) => {
        const s = b.toString()
        if (!s.startsWith('enc:')) throw new Error('bad')
        return s.slice(4)
      }
    },
    io: {
      read: (p) => files.get(p) ?? null,
      write: (p, b) => void files.set(p, b),
      remove: (p) => void files.delete(p)
    }
  }
}

describe('TokenStore', () => {
  it('round-trips an encrypted refresh token', () => {
    const f = fakes()
    const s = new TokenStore('t.bin', f.crypt, f.io)
    expect(s.load()).toBe(null)
    expect(s.save('rt')).toBe(true)
    expect(f.files.get('t.bin')?.toString()).toBe('enc:rt')
    expect(s.load()).toBe('rt')
  })
  it('never writes plain text when encryption is unavailable', () => {
    const f = fakes(false)
    const s = new TokenStore('t.bin', f.crypt, f.io)
    expect(s.save('rt')).toBe(false)
    expect(f.files.size).toBe(0)
  })
  it('an unreadable file loads as nothing', () => {
    const f = fakes()
    f.files.set('t.bin', Buffer.from('garbage'))
    expect(new TokenStore('t.bin', f.crypt, f.io).load()).toBe(null)
  })
  it('clear removes the file', () => {
    const f = fakes()
    const s = new TokenStore('t.bin', f.crypt, f.io)
    s.save('rt')
    s.clear()
    expect(f.files.size).toBe(0)
  })
})
