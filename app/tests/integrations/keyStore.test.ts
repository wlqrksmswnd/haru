import { describe, expect, it } from 'vitest'
import { IntegrationKeys } from '../../src/main/integrations/keyStore'
import type { Crypt, FileIo } from '../../src/main/google/tokenStore'

function setup(available = true) {
  const files = new Map<string, Buffer>()
  const crypt: Crypt = {
    available: () => available,
    encrypt: (s) => Buffer.from(Buffer.from(s, 'utf8').toString('base64'), 'utf8'),
    decrypt: (b) => Buffer.from(b.toString('utf8'), 'base64').toString('utf8')
  }
  const io: FileIo = {
    read: (p) => files.get(p) ?? null,
    write: (p, b) => void files.set(p, b),
    remove: (p) => void files.delete(p)
  }
  return { files, keys: new IntegrationKeys(crypt, io, 'k.bin') }
}

describe('IntegrationKeys', () => {
  it('sets, gets and removes keys without plain text on disk', () => {
    const { files, keys } = setup()
    expect(keys.get('notion')).toBeNull()
    keys.set('notion', 'sk-test-SECRET')
    keys.set('linear', 'other')
    expect(keys.get('notion')).toBe('sk-test-SECRET')
    expect(keys.get('linear')).toBe('other')
    expect(files.get('k.bin')!.toString('utf8')).not.toContain('sk-test-SECRET')
    keys.remove('notion')
    expect(keys.get('notion')).toBeNull()
    expect(keys.get('linear')).toBe('other')
    keys.remove('linear')
    expect(files.has('k.bin')).toBe(false)
  })

  it('refuses to store when encryption is unavailable', () => {
    const { files, keys } = setup(false)
    expect(() => keys.set('a', 'b')).toThrow()
    expect(files.size).toBe(0)
    expect(keys.get('a')).toBeNull()
  })

  it('reads a corrupt file as no key but never overwrites it', () => {
    const { files, keys } = setup()
    const bad = Buffer.from('%%%not-base64-json', 'utf8')
    files.set('k.bin', bad)
    expect(keys.get('a')).toBeNull()
    expect(() => keys.set('a', 'b')).toThrow('저장된 연동 키를 읽지 못했어요')
    expect(() => keys.remove('a')).toThrow('저장된 연동 키를 읽지 못했어요')
    expect(files.get('k.bin')).toBe(bad)
    expect(files.get('k.bin')!.equals(Buffer.from('%%%not-base64-json', 'utf8'))).toBe(true)
  })

  it('rejects an empty key', () => {
    const { files, keys } = setup()
    expect(() => keys.set('a', '')).toThrow()
    expect(files.size).toBe(0)
  })
})
