import fs from 'node:fs'
import path from 'node:path'

/** What a project description is made from. `mtime`: the newer of README / package.json (ms). */
export type ProjectSource = { readme: string[]; name?: string; description?: string; mtime: number }

const README_NAMES = ['README.md', 'readme.md', 'README']
const README_LINES = 5

/** A line with words in it: not blank, a badge or picture, HTML, or a `---`/`===` rule. */
export function isTextLine(line: string): boolean {
  const t = line.trim()
  if (t === '') return false
  if (t.startsWith('[![') || t.startsWith('![')) return false
  if (t.startsWith('<')) return false
  if (/^[-=*_]{3,}$/.test(t)) return false
  return t.replace(/^#+/, '').trim() !== ''
}

function mtimeOf(file: string): number {
  try {
    return Math.floor(fs.statSync(file).mtimeMs)
  } catch {
    return 0
  }
}

function readReadme(dir: string): { lines: string[]; mtime: number } {
  for (const name of README_NAMES) {
    const file = path.join(dir, name)
    let text: string
    try {
      text = fs.readFileSync(file, 'utf8')
    } catch {
      continue
    }
    const lines = text
      .split(/\r?\n/)
      .filter(isTextLine)
      .map((l) => l.trim().replace(/^#+/, '').trim())
      .slice(0, README_LINES)
    return { lines, mtime: mtimeOf(file) }
  }
  return { lines: [], mtime: 0 }
}

function readPackage(dir: string): { name?: string; description?: string; mtime: number } {
  const file = path.join(dir, 'package.json')
  let pkg: unknown
  try {
    pkg = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''))
  } catch {
    return { mtime: mtimeOf(file) }
  }
  const out: { name?: string; description?: string; mtime: number } = { mtime: mtimeOf(file) }
  if (pkg && typeof pkg === 'object' && !Array.isArray(pkg)) {
    const { name, description } = pkg as Record<string, unknown>
    if (typeof name === 'string' && name.trim() !== '') out.name = name.trim()
    if (typeof description === 'string' && description.trim() !== '')
      out.description = description.trim()
  }
  return out
}

/** Never throws: an unreadable file or broken JSON just counts as missing. */
export function readProjectSource(dir: string): ProjectSource {
  const readme = readReadme(dir)
  const { mtime, ...pkg } = readPackage(dir)
  return { readme: readme.lines, ...pkg, mtime: Math.max(readme.mtime, mtime) }
}
