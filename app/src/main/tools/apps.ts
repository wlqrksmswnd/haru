import { readdir } from 'node:fs/promises'
import path from 'node:path'
import { runPowerShell, type Exec } from '../shell'
import type { ToolOutcome } from '../commands/types'

export const APP_ALIASES: Record<string, string> = {
  디스코드: 'Discord',
  크롬: 'Google Chrome',
  스팀: 'Steam',
  스포티파이: 'Spotify',
  브이에스코드: 'Visual Studio Code'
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

export async function findShortcut(name: string, dirs: string[]): Promise<string | null> {
  const needles = [APP_ALIASES[name], name].filter(Boolean).map((s) => s.toLowerCase())
  const files: string[] = []
  for (const dir of dirs) await walkLnk(dir, files)
  for (const needle of needles) {
    const hit = files.find((f) => path.basename(f, path.extname(f)).toLowerCase().includes(needle))
    if (hit) return hit
  }
  return null
}

const bubble = (text: string): ToolOutcome => ({ present: { kind: 'bubble', text } })

export async function launchAppTool(exec: Exec, app: string, dirs: string[]): Promise<ToolOutcome> {
  const lnk = await findShortcut(app, dirs)
  if (!lnk) return bubble(`'${app}' 바로가기를 못 찾았어요`)
  const res = await runPowerShell(
    exec,
    `Start-Process -FilePath '${lnk.replace(/(['‘’‚‛])/g, '$1$1')}'`
  )
  if (res.code !== 0) return bubble(`${app} 켜기에 실패했어요`)
  return bubble(`${app} 켰어요`)
}
