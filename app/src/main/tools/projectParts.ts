import fs from 'node:fs'
import path from 'node:path'
import type { Project } from '../context/projects'

/**
 * Something inside a project that Haru can build or test: the project folder itself or one
 * subfolder (Haru's own repo is `app/` npm + `voice/` pytest). `label` is the project name
 * for the top folder, the folder name for a subfolder.
 */
export type Part = {
  label: string
  dir: string
  npm?: { scripts: Record<string, string> }
  pytest?: { python: string }
}

const SKIPPED = new Set(['node_modules', 'dist', 'out', 'build'])

/** Folders never searched for parts: dependencies, build output, dot folders (.git, .venv…). */
export function isSkippedFolder(name: string): boolean {
  return name.startsWith('.') || SKIPPED.has(name.toLowerCase())
}

/** Direct subfolders worth searching, by name; [] when the folder cannot be read. */
export function listSubfolders(dir: string): string[] {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !isSkippedFolder(e.name))
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b))
  } catch {
    return []
  }
}

function npmScripts(dir: string): Record<string, string> | null {
  try {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(dir, 'package.json'), 'utf8').replace(/^﻿/, '')
    )
    const scripts = (pkg as { scripts?: unknown } | null)?.scripts
    const out: Record<string, string> = {}
    if (scripts && typeof scripts === 'object') {
      for (const [k, v] of Object.entries(scripts)) if (typeof v === 'string') out[k] = v
    }
    return out
  } catch {
    return null // missing or unreadable: not an npm part
  }
}

/** A bare `tests/` folder counts only outside npm projects, where it is usually JavaScript. */
function pytestPython(dir: string, isNpm: boolean): string | null {
  const has = (name: string): boolean => fs.existsSync(path.join(dir, name))
  if (!has('pyproject.toml') && !has('pytest.ini') && (isNpm || !has('tests'))) return null
  const venv = path.join(dir, '.venv', 'Scripts', 'python.exe')
  return fs.existsSync(venv) ? venv : 'python'
}

function partOf(label: string, dir: string): Part | null {
  const scripts = npmScripts(dir)
  const python = pytestPython(dir, scripts !== null)
  if (!scripts && !python) return null
  return {
    label,
    dir,
    ...(scripts ? { npm: { scripts } } : {}),
    ...(python ? { pytest: { python } } : {})
  }
}

/** The project folder first, then its direct subfolders by name. */
export function findParts(project: Project): Part[] {
  const parts: Part[] = []
  const top = partOf(project.name, project.path)
  if (top) parts.push(top)
  for (const name of listSubfolders(project.path)) {
    const p = partOf(name, path.join(project.path, name))
    if (p) parts.push(p)
  }
  return parts
}
