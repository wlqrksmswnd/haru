import fs from 'node:fs'
import path from 'node:path'
import { defaultShortcutDirs } from '../tools/apps'

export type Config = {
  hotkey: string
  projectRoots: string[]
  characterImage: string | null
  shortcutDirs: string[]
}

export const DEFAULT_CONFIG = (home: string): Config => ({
  hotkey: 'Control+Shift+Space',
  projectRoots: [path.join(home, 'Desktop')],
  characterImage: null,
  shortcutDirs: defaultShortcutDirs()
})

/** projectPath -> approved commands */
export type Memory = { lastProject: string | null; approvedCommands: Record<string, string[]> }

export const DEFAULT_MEMORY: Memory = { lastProject: null, approvedCommands: {} }

export class JsonStore<T extends object> {
  private data: T

  constructor(
    private readonly file: string,
    defaults: T
  ) {
    this.data = { ...structuredClone(defaults), ...this.load() }
  }

  get(): T {
    return this.data
  }

  update(fn: (t: T) => void): void {
    fn(this.data)
    fs.mkdirSync(path.dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8')
    fs.renameSync(tmp, this.file)
  }

  private load(): Partial<T> {
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(this.file, 'utf8'))
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Partial<T>)
        : {}
    } catch {
      return {}
    }
  }
}
