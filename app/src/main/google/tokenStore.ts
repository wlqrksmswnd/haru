/** Encryption, injected: Electron safeStorage (DPAPI on Windows) in the app. */
export type Crypt = {
  available(): boolean
  encrypt(s: string): Buffer
  decrypt(b: Buffer): string
}
export type FileIo = {
  read(p: string): Buffer | null
  write(p: string, b: Buffer): void
  remove(p: string): void
}

/** The Google refresh token, encrypted on disk; never written in plain text. */
export class TokenStore {
  constructor(
    private readonly file: string,
    private readonly crypt: Crypt,
    private readonly io: FileIo
  ) {}

  load(): string | null {
    try {
      const b = this.io.read(this.file)
      if (!b || !this.crypt.available()) return null
      const s = this.crypt.decrypt(b)
      return s === '' ? null : s
    } catch {
      return null
    }
  }

  /** False when it could not be stored safely (nothing is written then). */
  save(refresh: string): boolean {
    if (!this.crypt.available()) return false
    try {
      this.io.write(this.file, this.crypt.encrypt(refresh))
      return true
    } catch (e) {
      // the file name says whose token (google-token.bin, spotify-token.bin); never the token
      console.error(`[haru] saving ${this.file.split(/[\\/]/).pop()} failed:`, e)
      return false
    }
  }

  clear(): void {
    try {
      this.io.remove(this.file)
    } catch {
      // already gone
    }
  }
}
