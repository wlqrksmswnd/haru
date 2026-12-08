import type { Crypt, FileIo } from '../google/tokenStore'

const UNREADABLE = '저장된 연동 키를 읽지 못했어요'

/** API keys of integrations (name -> key): one JSON object encrypted with DPAPI, never plain text. */
export class IntegrationKeys {
  constructor(
    private readonly crypt: Crypt,
    private readonly io: FileIo,
    private readonly file: string
  ) {}

  /** No file is an empty store; a file that cannot be read throws (callers must not overwrite it). */
  private loadStrict(): Record<string, string> {
    const b = this.io.read(this.file)
    if (!b) return {}
    try {
      if (!this.crypt.available()) throw new Error('encryption is not available')
      const parsed: unknown = JSON.parse(this.crypt.decrypt(b))
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('bad shape')
      const out: Record<string, string> = {}
      for (const [k, v] of Object.entries(parsed)) if (typeof v === 'string') out[k] = v
      return out
    } catch {
      throw new Error(UNREADABLE)
    }
  }

  get(name: string): string | null {
    try {
      const v = this.loadStrict()[name]
      return v === undefined || v === '' ? null : v
    } catch {
      return null
    }
  }

  /** Throws when it cannot be stored safely or the existing file is unreadable (nothing is written then). */
  set(name: string, key: string): void {
    if (key === '') throw new Error('빈 키는 저장하지 않아요')
    if (!this.crypt.available()) throw new Error('encryption is not available')
    const all = this.loadStrict()
    all[name] = key
    this.io.write(this.file, this.crypt.encrypt(JSON.stringify(all)))
  }

  remove(name: string): void {
    const all = this.loadStrict()
    if (!(name in all)) return
    delete all[name]
    if (Object.keys(all).length === 0) this.io.remove(this.file)
    else this.io.write(this.file, this.crypt.encrypt(JSON.stringify(all)))
  }
}
