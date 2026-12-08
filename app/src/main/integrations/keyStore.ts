import type { Crypt, FileIo } from '../google/tokenStore'

/** API keys of integrations (name -> key): one JSON object encrypted with DPAPI, never plain text. */
export class IntegrationKeys {
  constructor(
    private readonly crypt: Crypt,
    private readonly io: FileIo,
    private readonly file: string
  ) {}

  private load(): Record<string, string> {
    try {
      const b = this.io.read(this.file)
      if (!b || !this.crypt.available()) return {}
      const parsed: unknown = JSON.parse(this.crypt.decrypt(b))
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
      const out: Record<string, string> = {}
      for (const [k, v] of Object.entries(parsed)) if (typeof v === 'string') out[k] = v
      return out
    } catch {
      return {}
    }
  }

  get(name: string): string | null {
    const v = this.load()[name]
    return v === undefined || v === '' ? null : v
  }

  /** Throws when it cannot be stored safely (nothing is written then). */
  set(name: string, key: string): void {
    if (!this.crypt.available()) throw new Error('encryption is not available')
    const all = this.load()
    all[name] = key
    this.io.write(this.file, this.crypt.encrypt(JSON.stringify(all)))
  }

  remove(name: string): void {
    const all = this.load()
    if (!(name in all)) return
    delete all[name]
    if (Object.keys(all).length === 0) this.io.remove(this.file)
    else this.io.write(this.file, this.crypt.encrypt(JSON.stringify(all)))
  }
}
