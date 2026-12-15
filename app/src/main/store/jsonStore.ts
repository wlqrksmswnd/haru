import fs from 'node:fs'
import path from 'node:path'
import { defaultShortcutDirs } from '../tools/apps'
import type { LearnedPhrase } from '../learn/phrases'
import type { RuleEntry } from '../learn/rules'
import type { Macro } from '../learn/macros'
import type { TimerEntry } from '../routine/timers'
import type { Routine } from '../routine/routines'
import type { CachedTools } from '../integrations/config'

export type Config = {
  /** Listen (talk to Haru). */
  hotkey: string
  /** Hide/show Haru. */
  hideHotkey: string
  /** Character image size in px (menu: 100/140/180). */
  characterSize: number
  /** Character opacity 0.2..1 (bubbles and cards stay opaque). */
  characterOpacity: number
  projectRoots: string[]
  characterImage: string | null
  shortcutDirs: string[]
  wakeWordEnabled: boolean
  wakeThreshold: number
  /** Once called, stay and listen until sent back (stage 3.6 ①-2). False: one command a call. */
  continuousListening: boolean
  /** Ask before new risky actions (stage 3.5 safety). Blocked commands stay blocked either way. */
  safeMode: boolean
  /** MCP integrations as the user wrote them (stage 3.5-8); read with parseIntegrations. */
  integrations: unknown[]
  /** Public client id of the user's own Spotify app (not a secret). */
  spotifyClientId: string
  /** Text size in the sheet, 12..20 px. */
  sheetFontSize: number
  /** How long a short result card stays, 3..30 seconds. */
  resultCardSeconds: number
  /** The sheet's background: Windows' blur, or a plain dark one where it does not work. */
  sheetGlass: 'acrylic' | 'solid'
}

export const DEFAULT_CONFIG = (home: string): Config => ({
  hotkey: 'F8',
  /** empty: no hide key (hide from the menu or tray) */
  hideHotkey: '',
  characterSize: 140,
  characterOpacity: 1,
  projectRoots: [path.join(home, 'Desktop')],
  characterImage: null,
  shortcutDirs: defaultShortcutDirs(),
  wakeWordEnabled: true,
  wakeThreshold: 0.5,
  continuousListening: true,
  safeMode: true,
  integrations: [],
  spotifyClientId: '',
  sheetFontSize: 14,
  resultCardSeconds: 4,
  sheetGlass: 'acrylic'
})

/**
 * Stage 4 first moved listening to F7 and made F8 the hide key; F7 clashed with other programs,
 * so listening is F8 again with no hide key (user decision 2026-12-06). Undo that move.
 */
export function migrateHotkeys(c: Config): void {
  if (c.hotkey === 'F7' && c.hideHotkey === 'F8') {
    c.hotkey = 'F8'
    c.hideHotkey = ''
  }
}

const clampNum = (n: unknown, lo: number, hi: number, dflt: number): number =>
  typeof n !== 'number' || !Number.isFinite(n) ? dflt : Math.min(hi, Math.max(lo, n))
export const clampSize = (n: unknown): number => Math.round(clampNum(n, 80, 240, 140))
export const clampOpacity = (n: unknown): number => clampNum(n, 0.2, 1, 1)
export const clampFontPx = (n: unknown): number => Math.round(clampNum(n, 12, 20, 14))
export const clampCardSeconds = (n: unknown): number => clampNum(n, 3, 30, 4)

/** Wake word threshold: non-finite or non-number falls back to 0.5, otherwise clamped to 0.05..0.95. */
export function clampThreshold(n: unknown): number {
  if (typeof n !== 'number' || !Number.isFinite(n)) return 0.5
  return Math.min(0.95, Math.max(0.05, n))
}

export type Memory = {
  lastProject: string | null
  /** projectPath -> approved commands, most recently chosen first */
  approvedCommands: Record<string, string[]>
  /** Where the user dragged the character (its top-left, screen DIPs); null = default corner */
  characterPos: { x: number; y: number } | null
  /** Learned app names: normalizeAlias(spoken) -> shortcut name ("디코" -> "Discord") */
  appAliases: Record<string, string>
  /** Learned project names: normalizeAlias(spoken) -> project folder name */
  projectAliases: Record<string, string>
  /** Claude Code hook endpoint: the token its hooks send and the port Haru listens on. */
  claudeNotify: { token: string; port: number } | null
  /** Learned phrase templates: phraseKey -> template ("port|{} 날려" -> killPort). */
  learnedPhrases: Record<string, LearnedPhrase>
  /** projectPath -> one-line description and the README/package.json mtime it was made from. */
  projectDescriptions: Record<string, { text: string | null; mtime: number }>
  /** "기억해: …": what the user asked Haru to keep in mind, oldest first (sent to the AI). */
  rules: RuleEntry[]
  /** Macros: macroKey(name) -> the commands it runs in order ("집중 모드"). */
  macros: Record<string, Macro>
  /**
   * Google, when connected (the token itself is in google-token.bin, encrypted): the account,
   * mail ids already looked at (null until the first check), reminders already shown
   * (key -> when) and the last day the to-do digest was shown.
   */
  google: {
    email: string
    seenMail: string[] | null
    /** When the first mail check ran: older unread mail is never told as new. */
    mailSince: number | null
    firedReminders: Record<string, number>
    todoDigestDate: string | null
    /** What the user granted at sign-in (Google Tasks is optional). */
    scopes?: string[]
  } | null
  /** Programs the user said are (include) or are not (exclude) games: exe names, lowercase. */
  games: { include: string[]; exclude: string[] }
  /** Reminders and timers (stage 3.5-4), kept across a restart. */
  timers: TimerEntry[]
  /** Routines: commands on chosen days at a time (stage 3.5-4). */
  routines: Routine[]
  /** Tool lists fetched from each integration server, so the AI request can carry them (stage 3.5-8). */
  integrationTools: Record<string, CachedTools>
}

export const DEFAULT_MEMORY: Memory = {
  lastProject: null,
  approvedCommands: {},
  characterPos: null,
  appAliases: {},
  projectAliases: {},
  claudeNotify: null,
  learnedPhrases: {},
  projectDescriptions: {},
  rules: [],
  macros: {},
  google: null,
  games: { include: [], exclude: [] },
  timers: [],
  routines: [],
  integrationTools: {}
}

export class JsonStore<T extends object> {
  private data: T
  /** Why the existing file could not be used (null when it loaded or did not exist). */
  loadError: string | null = null
  /** Where the unreadable original was moved to (null if nothing was moved). */
  backupPath: string | null = null

  constructor(
    readonly file: string,
    defaults: T
  ) {
    this.data = { ...structuredClone(defaults), ...this.load() }
  }

  get(): T {
    return this.data
  }

  update(fn: (t: T) => void): void {
    fn(this.data)
    if (this.loadError && !this.backupPath) {
      // The bad original could not be moved aside; never overwrite the user's only copy.
      console.error(`[haru] not saving ${this.file}: original is unreadable and was not backed up`)
      return
    }
    fs.mkdirSync(path.dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8')
    fs.renameSync(tmp, this.file)
  }

  private load(): Partial<T> {
    let text: string
    try {
      text = fs.readFileSync(this.file, 'utf8')
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {}
      this.loadError = e instanceof Error ? e.message : String(e)
      return {} // unreadable but present: leave it alone (no backup → update() won't write)
    }
    try {
      const parsed: unknown = JSON.parse(text.replace(/^﻿/, ''))
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Partial<T>
      throw new Error('top-level value is not an object')
    } catch (e) {
      this.loadError = e instanceof Error ? e.message : String(e)
      this.moveAside()
      return {}
    }
  }

  private moveAside(): void {
    const dest = `${this.file}.bad-${Date.now()}`
    try {
      fs.renameSync(this.file, dest)
      this.backupPath = dest
    } catch (e) {
      console.error(`[haru] could not back up unreadable ${this.file}:`, e)
    }
  }
}
