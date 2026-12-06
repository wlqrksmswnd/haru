import path from 'node:path'

/**
 * File search (stage 3.5-3): Windows Search's index, asked in its SQL through the desktop helper
 * (Search.CollatorDSO). The SQL is built here, in a pure function: words lose every character
 * that is not a letter or a digit, so no quote or wildcard of the user's reaches the query, and the
 * scope stays the user's folder. Paths come from System.ItemUrl ("file:C:/Users/..."):
 * System.ItemPathDisplay is translated ("C:\사용자\...") and cannot be opened.
 */
export type FileKind = 'any' | 'document' | 'picture' | 'music' | 'video' | 'folder'
export type FileQuery = { words: string[]; kind: FileKind }
export type FoundFile = { path: string; name: string; folder: string; modified: number; isFolder: boolean }
/** What the helper's `search` sends back, one row per item. */
export type HostRows = { path: string; name: string; modified: string; kind: string }[]

const MAX_WORDS = 6
const MAX_WORD = 40

const clean = (w: string): string => w.replace(/[^\p{L}\p{N}]/gu, '').slice(0, MAX_WORD)

export function searchSql(q: FileQuery, scope: string, limit = 20): string | null {
  const words = q.words.map(clean).filter((w) => w !== '').slice(0, MAX_WORDS)
  if (words.length === 0 && q.kind === 'any') return null
  const root = scope.replace(/\\/g, '/').replace(/'/g, "''")
  // AppData holds the Start Menu and app caches, not the user's files (and on this PC the index
  // held nothing else, which hid the name walk)
  const where = [`SCOPE='file:${root}'`, `NOT SCOPE='file:${root}/AppData'`]
  if (words.length > 0) {
    const content = `CONTAINS(*, '${words.map((w) => `"${w}*"`).join(' AND ')}')`
    const name = words.map((w) => `System.FileName LIKE '%${w}%'`).join(' AND ')
    where.push(`(${content} OR (${name}))`)
  }
  if (q.kind !== 'any') where.push(`System.Kind = '${q.kind}'`)
  return (
    `SELECT TOP ${limit} System.ItemUrl, System.ItemNameDisplay, System.DateModified, System.Kind ` +
    `FROM SYSTEMINDEX WHERE ${where.join(' AND ')} ORDER BY System.Search.Rank DESC`
  )
}

export function toFound(rows: HostRows): FoundFile[] {
  const seen = new Set<string>()
  const out: FoundFile[] = []
  for (const r of rows) {
    if (typeof r?.path !== 'string' || r.path === '' || seen.has(r.path)) continue
    seen.add(r.path)
    const t = Date.parse(r.modified)
    out.push({
      path: r.path,
      name: typeof r.name === 'string' && r.name !== '' ? r.name : path.win32.basename(r.path),
      folder: path.win32.dirname(r.path),
      modified: Number.isFinite(t) ? t : 0,
      isFolder: typeof r.kind === 'string' && r.kind.split(',').includes('folder')
    })
  }
  return out
}
