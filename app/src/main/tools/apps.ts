import { readdir } from 'node:fs/promises'
import path from 'node:path'
import { runPowerShell, type Exec } from '../shell'
import type { ToolOutcome } from '../commands/types'
import { normalizeAlias } from '../context/projects'

export const APP_ALIASES: Record<string, string> = {
  디스코드: 'Discord',
  디코: 'Discord',
  크롬: 'Google Chrome',
  스팀: 'Steam',
  스포티파이: 'Spotify',
  브이에스코드: 'Visual Studio Code'
}

/**
 * The alias for a spoken app name, ignoring spaces and case, with a leading "VS" read as
 * 브이에스 ("VS 코드" = 브이에스코드). No Latin alias key: the keys are name-guess candidates too,
 * and "vs코드" would pull "코드" to VS Code.
 */
function aliasOf(name: string): string | undefined {
  const k = name.replace(/\s+/g, '').toLowerCase()
  return APP_ALIASES[name] ?? APP_ALIASES[k] ?? APP_ALIASES[k.replace(/^vs/, '브이에스')]
}

export function defaultShortcutDirs(): string[] {
  const dirs: string[] = []
  const sub = path.join('Microsoft', 'Windows', 'Start Menu', 'Programs')
  if (process.env.ProgramData) dirs.push(path.join(process.env.ProgramData, sub))
  if (process.env.APPDATA) dirs.push(path.join(process.env.APPDATA, sub))
  return dirs
}

async function walkLnk(dir: string, out: string[]): Promise<void> {
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const e of entries) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) await walkLnk(full, out)
    else if (e.name.toLowerCase().endsWith('.lnk')) out.push(full)
  }
}

// Start Menu folders often hold an uninstaller/installer next to the app itself.
const INSTALLER = /uninstall|install|제거|삭제|setup/i

/** 0 = exact, 1 = prefix, 2 = substring, null = no match or an unwanted installer. */
function rank(base: string, needle: string): number | null {
  if (INSTALLER.test(base) && !INSTALLER.test(needle)) return null
  if (base === needle) return 0
  if (base.startsWith(needle)) return 1
  if (base.includes(needle)) return 2
  return null
}

export async function findShortcut(
  name: string,
  dirs: string[],
  learned?: string
): Promise<string | null> {
  // A learned alias may point at a name the user said ("디코" -> "크롬"), so expand it too.
  const needles = [learned && aliasOf(learned), learned, aliasOf(name), name]
    .filter((s): s is string => !!s)
    .map((s) => s.toLowerCase())
  const files: string[] = []
  for (const dir of dirs) await walkLnk(dir, files)
  for (const needle of needles) {
    let best: { file: string; rank: number } | null = null
    for (const f of files) {
      const r = rank(path.basename(f, path.extname(f)).toLowerCase(), needle)
      if (r !== null && (!best || r < best.rank)) best = { file: f, rank: r }
    }
    if (best) return best.file
  }
  return null
}

/**
 * Whether a shortcut is named exactly this (or its alias, or a learned one), ignoring case: "넷플릭스
 * 틀어줘" with a 넷플릭스 app is the app, not a song (stage 3.5-8). Unlike findShortcut no prefix or
 * part of a name counts, or "Word 틀어줘" would start any "Microsoft Word …".
 */
export async function hasShortcutNamed(name: string, dirs: string[], learned?: string): Promise<boolean> {
  const key = (s: string): string => s.replace(/\s+/g, '').toLowerCase()
  const needles = new Set(
    [learned && aliasOf(learned), learned, aliasOf(name), name].filter((s): s is string => !!s).map(key)
  )
  const files: string[] = []
  for (const dir of dirs) await walkLnk(dir, files)
  return files.some((f) => {
    const base = path.basename(f, path.extname(f))
    return !INSTALLER.test(base) && needles.has(key(base))
  })
}

const MAX_SHORTCUT_NAMES = 300

/** Shortcut names (no extension) the AI may choose from: no installers, no duplicates, sorted. */
export async function listShortcutNames(dirs: string[]): Promise<string[]> {
  const files: string[] = []
  for (const dir of dirs) await walkLnk(dir, files)
  const names = new Set<string>()
  for (const f of files) {
    const base = path.basename(f, path.extname(f))
    if (!INSTALLER.test(base)) names.add(base)
  }
  return [...names].sort((a, b) => a.localeCompare(b, 'ko')).slice(0, MAX_SHORTCUT_NAMES)
}

const bubble = (text: string): ToolOutcome => ({ present: { kind: 'bubble', text } })

export async function launchAppTool(
  exec: Exec,
  app: string,
  dirs: string[],
  aliases: Record<string, string> = {}
): Promise<ToolOutcome> {
  const lnk = await findShortcut(app, dirs, aliases[normalizeAlias(app)])
  if (!lnk) return { ...bubble(`'${app}' 바로가기를 못 찾았어요`), miss: true }
  const res = await runPowerShell(
    exec,
    `Start-Process -FilePath '${lnk.replace(/(['‘’‚‛])/g, '$1$1')}'`
  )
  if (res.code !== 0) return bubble(`${app} 켜기에 실패했어요`)
  return { ...bubble(`${app} 켰어요`), ok: true }
}
