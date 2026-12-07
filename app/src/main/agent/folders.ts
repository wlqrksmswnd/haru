import path from 'node:path'
import { knownFolderOf, type KnownFolder } from '../commands/fileParse'

/**
 * Stage 3.5-5: the folders a delegated task names ("다운로드 폴더 정리해줘") become paths the agent
 * may read (--add-dir and its read scope; writing there still asks). Known folders, drives ("D
 * 드라이브"), absolute paths outside system folders, and else a folder of that name two levels
 * under a known folder. Anything not found is dropped: inside the user folder it is readable anyway.
 */
const MAX_FOLDERS = 5
const SEARCH_UNDER: KnownFolder[] = ['desktop', 'documents', 'downloads', 'pictures', 'music', 'videos', 'home']
const W = path.win32

export type FolderDeps = {
  known: (f: KnownFolder) => string
  /** absolute paths of the folders directly inside */
  listDirs: (dir: string) => Promise<string[]>
  home: string
}

function drive(name: string): string | null {
  const m = name.replace(/\s+/g, '').match(/^([A-Za-z])(?::|:\\|드라이브)$/)
  return m ? `${m[1].toUpperCase()}:\\` : null
}

/** An absolute path the user named, unless it is a system folder or another user's. */
function absolute(name: string, home: string): string | null {
  if (!/^[A-Za-z]:[\\/]/.test(name)) return null
  const p = W.resolve(name)
  const low = p.toLowerCase()
  const sys = /^[a-z]:\\(windows|program files|program files \(x86\)|programdata)(\\|$)/
  if (sys.test(low)) return null
  const users = /^[a-z]:\\users(\\|$)/
  const h = W.resolve(home).toLowerCase()
  if (users.test(low) && !(low === h || low.startsWith(h + '\\'))) return null
  return p
}

async function byName(name: string, d: FolderDeps): Promise<string | null> {
  const want = name.replace(/\s*폴더$/, '').trim().toLowerCase()
  if (want === '') return null
  for (const f of SEARCH_UNDER) {
    let level = [d.known(f)]
    for (let depth = 0; depth < 2; depth++) {
      const next: string[] = []
      for (const dir of level) {
        let subs: string[] = []
        try {
          subs = await d.listDirs(dir)
        } catch {
          continue
        }
        const hit = subs.find((s) => W.basename(s).toLowerCase() === want)
        if (hit) return hit
        next.push(...subs)
      }
      level = next
    }
  }
  return null
}

export async function resolveFolders(names: string[], d: FolderDeps): Promise<string[]> {
  const out: string[] = []
  for (const raw of names) {
    if (out.length >= MAX_FOLDERS) break
    const name = raw.trim()
    const known = knownFolderOf(name)
    const p = known ? d.known(known) : (drive(name) ?? absolute(name, d.home) ?? (await byName(name, d)))
    if (p && !out.some((x) => x.toLowerCase() === p.toLowerCase())) out.push(p)
  }
  return out
}
