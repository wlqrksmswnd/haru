import path from 'node:path'
import type { ActionId, CardRow, Presentation, ToolOutcome } from '../commands/types'
import type { KnownFolder } from '../commands/fileParse'
import type { DesktopHost } from './desktopHost'
import { isRunnableFile } from '../safety/policy'
import { searchSql, toFound, type FileKind, type FileQuery, type FoundFile } from './fileSearch'

/**
 * Files (stage 3.5-3): find by name and content in Windows Search's index, open a folder, list
 * recently used files. A found file opens with its own app; a program or script is only shown in
 * its folder. No file content leaves the PC: the index does the search.
 *
 * Fallback: when the index gives nothing (or is off), the user's folders are walked by file name
 * only, within limits (this PC's index held no user folders, 2026-12-07).
 */
export type FileTools = {
  find(q: FileQuery): Promise<ToolOutcome>
  openFolder(folder: KnownFolder | null, name: string): Promise<ToolOutcome>
  recent(): Promise<ToolOutcome>
}
/** `mtime` only when readDir already has it; otherwise `FileDeps.mtime` is asked for matches. */
export type DirEntry = { name: string; isDir: boolean; mtime?: number }
export type FileDeps = {
  host: Pick<DesktopHost, 'request'>
  /** The search scope: the user's folder. */
  home: string
  knownPath(f: KnownFolder): string
  projectPath(name: string): Promise<string | null>
  /** Electron's shell.openPath: '' when it opened, else the error. */
  openPath(p: string): Promise<string>
  reveal(p: string): void
  exists(p: string): boolean
  isDir(p: string): boolean
  recentDir: string
  listRecent(dir: string): Promise<{ path: string; mtime: number }[]>
  now(): number
  /** The name walk; without it, no fallback. */
  readDir?(dir: string): Promise<DirEntry[]>
  mtime?(p: string): Promise<number>
  walkRoots?: string[]
}

const SHOWN = 5
const RECENT = 8
const WALK_DEPTH = 4
const WALK_ENTRIES = 5_000
const WALK_MS = 2_000
const WALK_SKIP = new Set(['node_modules', 'appdata', '$recycle.bin', '.git', '.venv', '__pycache__'])
const KIND_LABEL: Record<Exclude<FileKind, 'any'>, string> = {
  document: '문서',
  picture: '사진',
  music: '음악',
  video: '동영상',
  folder: '폴더'
}
const EXT: Record<Exclude<FileKind, 'any' | 'folder'>, string[]> = {
  document: ['txt', 'md', 'pdf', 'doc', 'docx', 'hwp', 'hwpx', 'xls', 'xlsx', 'ppt', 'pptx', 'csv', 'rtf', 'odt'],
  picture: ['jpg', 'jpeg', 'png', 'gif', 'heic', 'webp', 'bmp', 'tif', 'tiff', 'svg'],
  music: ['mp3', 'wav', 'flac', 'm4a', 'aac', 'ogg', 'wma'],
  video: ['mp4', 'mov', 'mkv', 'avi', 'wmv', 'webm', 'm4v']
}

const bubble = (text: string): Presentation => ({ kind: 'bubble', text })
/** 을 after a final consonant, else 를 (Hangul only; anything else gets 을). */
function eul(word: string): string {
  const c = word.charCodeAt(word.length - 1) - 0xac00
  return c >= 0 && c < 11172 && c % 28 === 0 ? '를' : '을'
}

function day(ms: number, now: number): string {
  const d = new Date(ms)
  const md = `${d.getMonth() + 1}/${d.getDate()}`
  return d.getFullYear() === new Date(now).getFullYear() ? md : `${d.getFullYear()}/${md}`
}

function ofKind(e: { name: string; isDir: boolean }, kind: FileKind): boolean {
  if (kind === 'folder') return e.isDir
  if (e.isDir) return false
  if (kind === 'any') return true
  const ext = e.name.slice(e.name.lastIndexOf('.') + 1).toLowerCase()
  return EXT[kind].includes(ext)
}

export function createFileTools(d: FileDeps): FileTools {
  const describe = (q: FileQuery): string => {
    const what = q.words.join(' ')
    if (what === '') return KIND_LABEL[q.kind as Exclude<FileKind, 'any'>] ?? '파일'
    return `'${what}' ${q.kind === 'any' ? '파일' : KIND_LABEL[q.kind]}`
  }

  const choose = (f: FoundFile) => async (): Promise<Presentation | ToolOutcome> => {
    if (!d.exists(f.path)) return bubble('그 파일이 없어졌어요')
    if (!f.isFolder && isRunnableFile(f.path)) {
      d.reveal(f.path)
      return bubble('실행 파일이라 폴더만 보여 드려요')
    }
    const err = await d.openPath(f.path)
    if (err) return bubble(`열지 못했어요: ${err}`)
    return { present: bubble(`${f.name} 열었어요`), ok: true }
  }

  /** A search card (5 rows, open and folder buttons) or the recent card (8 rows, open buttons). */
  const listCard = (title: string, files: FoundFile[], recent = false): ToolOutcome => {
    const limit = recent ? RECENT : SHOWN
    const shown = files.slice(0, limit)
    const rows: CardRow[] = shown.map((f, i) => ({
      label: String(i + 1),
      value: `${f.name} — ${path.win32.basename(f.folder)}${f.modified ? ` · ${day(f.modified, d.now())}` : ''}`
    }))
    const actions: { id: ActionId; label: string }[] = shown.flatMap((_, i) => [
      { id: `pick:${i}` as const, label: `${i + 1}번 열기` },
      ...(recent ? [] : [{ id: `reveal:${i}` as const, label: `${i + 1}번 폴더` }])
    ])
    const count = files.length > limit ? `${files.length}개 중 ${limit}개` : `${files.length}개`
    const choices = shown.map(choose)
    return {
      confirm: {
        prompt: { kind: 'card', title: recent ? title : `${title} ${count}`, rows, actions },
        run: choices[0],
        choices,
        reveal: shown.map((f) => () => d.reveal(f.path))
      }
    }
  }

  /** Breadth first over the user's folders, by name only, within the limits. */
  const walk = async (q: FileQuery): Promise<FoundFile[]> => {
    if (!d.readDir || !d.walkRoots) return []
    const words = q.words.map((w) => w.toLowerCase()).filter((w) => w !== '')
    // a name missing one of three or more words still counts when none has them all
    // ("도쿄 여행 메모" finds "도쿄 여행.txt")
    const nearNeed = words.length >= 2 ? words.length - 1 : words.length
    const start = d.now()
    const full: { p: string; e: DirEntry; dir: string }[] = []
    const near: typeof full = []
    let seen = 0
    const queue = d.walkRoots.map((r) => ({ dir: r, depth: 0 }))
    const spent = (): boolean => seen >= WALK_ENTRIES || d.now() - start >= WALK_MS
    walking: while (queue.length > 0 && !spent()) {
      const { dir, depth } = queue.shift()!
      let entries: DirEntry[]
      try {
        entries = await d.readDir(dir)
      } catch {
        continue
      }
      for (const e of entries) {
        seen++
        if (spent()) break walking
        const lower = e.name.toLowerCase()
        if (e.isDir && (lower.startsWith('.') || WALK_SKIP.has(lower))) continue
        const p = path.win32.join(dir, e.name)
        if (e.isDir && depth + 1 < WALK_DEPTH) queue.push({ dir: p, depth: depth + 1 })
        if (!ofKind(e, q.kind)) continue
        const hits = words.filter((w) => lower.includes(w)).length
        if (hits === words.length) full.push({ p, e, dir })
        else if (hits >= nearNeed && hits > 0) near.push({ p, e, dir })
      }
    }
    const chosen = (full.length > 0 ? full : near).slice(0, 200)
    // only the matches are statted: a folder of thousands of photos costs no stat each
    const out: FoundFile[] = []
    for (const { p, e, dir } of chosen) {
      let modified = e.mtime ?? 0
      if (d.mtime) {
        try {
          modified = await d.mtime(p)
        } catch {
          continue // gone meanwhile
        }
      }
      out.push({ path: p, name: e.name, folder: dir, modified, isFolder: e.isDir })
    }
    return out.sort((a, b) => b.modified - a.modified).slice(0, 20)
  }

  /** The index first, the name walk when it gives nothing. */
  const search = async (q: FileQuery): Promise<{ files: FoundFile[] } | { error: string }> => {
    const sql = searchSql(q, d.home)
    if (!sql) return { error: '무엇을 찾을지 말해 주세요' }
    const r = await d.host.request({ op: 'search', sql })
    let files = r.ok ? toFound(r.rows ?? []) : []
    if (q.words.length === 0) files.sort((a, b) => b.modified - a.modified)
    if (files.length === 0) files = await walk(q)
    if (files.length > 0 || r.ok || d.readDir) return { files }
    return { error: r.error === 'no index' ? 'Windows 검색 색인을 쓸 수 없어요' : '파일을 찾지 못했어요' }
  }

  return {
    async find(q) {
      const r = await search(q)
      if ('error' in r) return { present: bubble(r.error) }
      if (r.files.length === 0) {
        const what = describe(q)
        return { present: bubble(`${what}${eul(what)} 못 찾았어요`), miss: true }
      }
      return listCard(describe(q), r.files)
    },

    async openFolder(folder, name) {
      const target = folder ? d.knownPath(folder) : await d.projectPath(name)
      if (target) {
        const err = await d.openPath(target)
        if (err) return { present: bubble(`열지 못했어요: ${err}`) }
        return { present: bubble(`${name} 폴더를 열었어요`), ok: true }
      }
      const q: FileQuery = { words: [name], kind: 'folder' }
      const r = await search(q)
      if ('error' in r) return { present: bubble(r.error) }
      if (r.files.length === 0) return { present: bubble(`'${name}' 폴더를 못 찾았어요`), miss: true }
      return listCard(`'${name}' 폴더`, r.files)
    },

    async recent() {
      const links = (await d.listRecent(d.recentDir))
        .filter((l) => l.path.toLowerCase().endsWith('.lnk'))
        .sort((a, b) => b.mtime - a.mtime)
      const out: FoundFile[] = []
      const seen = new Set<string>()
      for (const l of links) {
        if (out.length >= RECENT) break
        const r = await d.host.request({ op: 'lnkTarget', path: l.path })
        const t = r.ok ? r.target : undefined
        if (!t || seen.has(t.toLowerCase()) || !d.exists(t) || d.isDir(t)) continue
        seen.add(t.toLowerCase())
        out.push({ path: t, name: path.win32.basename(t), folder: path.win32.dirname(t), modified: l.mtime, isFolder: false })
      }
      if (out.length === 0) return { present: bubble('최근 파일이 없어요') }
      return listCard('최근 파일', out, true)
    }
  }
}
