import fs from 'node:fs'
import path from 'node:path'

/**
 * Stage 3.5-5 file helpers for index.ts: where claude.exe is (plan "기록" Task 1: run the exe,
 * not the claude.cmd wrapper), the files a run made, and run folders old enough to recycle.
 */
export function findClaude(o: {
  exists: (p: string) => boolean
  home: string
  appData: string
  pathEnv: string
}): string | null {
  const candidates = [
    path.win32.join(o.home, '.local', 'bin', 'claude.exe'),
    path.win32.join(o.appData, 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'),
    ...o.pathEnv
      .split(';')
      .map((d) => d.trim().replace(/^"|"$/g, ''))
      .filter((d) => d !== '')
      .map((d) => path.win32.join(d, 'claude.exe'))
  ]
  return candidates.find((c) => o.exists(c)) ?? null
}

/** Files in a run folder and one level of subfolders, newest first. */
export async function listWorkFiles(dir: string): Promise<string[]> {
  const out: { p: string; t: number }[] = []
  const walk = async (d: string, depth: number): Promise<void> => {
    for (const e of await fs.promises.readdir(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) {
        if (depth < 1) await walk(p, depth + 1)
      } else if (e.isFile()) {
        out.push({ p, t: (await fs.promises.stat(p)).mtimeMs })
      }
    }
  }
  await walk(dir, 0)
  return out.sort((a, b) => b.t - a.t).map((x) => x.p)
}

export const RUN_DIR_TTL_MS = 30 * 86_400_000

/** Run folders (YYYYMMDD-HHmmss) older than 30 days; other names are left alone. */
export function oldRunDirs(names: string[], now: Date): string[] {
  return names.filter((n) => {
    const m = n.match(/^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/)
    if (!m) return false
    const t = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime()
    return now.getTime() - t > RUN_DIR_TTL_MS
  })
}
