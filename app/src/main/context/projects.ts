import fs from 'node:fs'
import path from 'node:path'

export type Project = { name: string; path: string }
export type ForegroundInfo = { title: string; processName: string } | null
export type Resolution = { project: Project } | { error: string }

export function listProjects(roots: string[]): Project[] {
  const out: Project[] = []
  for (const root of roots) {
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(root, { withFileTypes: true })
    } catch {
      continue
    }
    for (const e of entries) {
      if (!e.isDirectory()) continue
      const dir = path.join(root, e.name)
      if (fs.existsSync(path.join(dir, 'package.json')) || fs.existsSync(path.join(dir, '.git'))) {
        out.push({ name: e.name, path: dir })
      }
    }
  }
  return out
}

const VSCODE_SUFFIX = ' - Visual Studio Code'

export function projectFromVSCodeTitle(title: string): string | null {
  if (!title.endsWith(VSCODE_SUFFIX)) return null
  const parts = title.slice(0, -VSCODE_SUFFIX.length).split(' - ')
  const name = parts[parts.length - 1].replace(/^●\s*/, '').trim()
  return name || null
}

export function normalizeName(s: string): string {
  return s.toLowerCase().replace(/[\s_-]+/g, '')
}

const normalizePath = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()

function findByName(name: string, projects: Project[]): Project | undefined {
  const n = normalizeName(name)
  if (!n) return undefined
  return (
    projects.find((p) => normalizeName(p.name) === n) ??
    projects.find((p) => normalizeName(p.name).includes(n))
  )
}

export function resolveProject(
  spoken: string | undefined,
  fg: ForegroundInfo,
  lastProject: string | null,
  projects: Project[]
): Resolution {
  if (spoken) {
    const hit = findByName(spoken, projects)
    return hit ? { project: hit } : { error: `'${spoken}' 프로젝트를 못 찾았어요` }
  }
  const title = fg ? projectFromVSCodeTitle(fg.title) : null
  const fromFg = title
    ? projects.find((p) => normalizeName(p.name) === normalizeName(title))
    : undefined
  if (fromFg) return { project: fromFg }
  if (lastProject) {
    const last = projects.find((p) => normalizePath(p.path) === normalizePath(lastProject))
    if (last) return { project: last }
  }
  return { error: '어느 프로젝트인지 모르겠어요. 프로젝트 이름을 말해 주세요' }
}
