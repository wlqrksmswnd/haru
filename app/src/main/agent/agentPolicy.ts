import path from 'node:path'
import { classifyCommand, scriptPieces } from '../safety/policy'

/**
 * Stage 3.5-5: Haru judges every tool call of the background agent (claude -p) through a
 * PreToolUse hook. Anything not listed here is refused. The agent never asks the user: an `ask`
 * call is refused and shown on the result card, where "해줘" lets that exact call through for the
 * resumed run. Shell commands pass only when every part is provably a read in scope. A command that
 * names a secret place (dot folder, AppData, secret-looking file) is blocked, so "모두 해줘" cannot
 * open it; any other doubt asks, since the card shows the exact command.
 */
export type AgentScope = {
  home: string
  /** The agent's own folder (%APPDATA%\Haru\agent\<time>): the only place it may write. */
  workDir: string
  /** Folders the user named aloud: readable even outside the user folder. */
  extraDirs: string[]
  /** callKey()s the user allowed with "해줘" for this run. */
  approved: string[]
}
export type ToolCall = { tool: string; input: Record<string, unknown> }
export type AgentVerdict =
  | { decision: 'allow' }
  | { decision: 'deny'; class: 'ask' | 'block'; reason: string; label: string }

const W = path.win32
const ALLOW: AgentVerdict = { decision: 'allow' }
type Deny = { class: 'ask' | 'block'; reason: string }
const ask = (reason: string): Deny => ({ class: 'ask', reason })
const block = (reason: string): Deny => ({ class: 'block', reason })

const OUT_OF_SCOPE = '읽기 범위 밖'
/** dot folders, AppData, secret-looking names, other users: never read, not even with "해줘" */
const SECRET_PLACE = '비밀 자리'
const FILE_CHANGE = '파일 바꾸기'
const SCRIPT = '스크립트 실행'
const PROGRAM = '프로그램 실행'

// .NET methods that only read or format a value
const READ_METHODS = new Set(
  [
    'ToString', 'ToLower', 'ToUpper', 'ToLowerInvariant', 'ToUpperInvariant', 'Trim', 'TrimStart', 'TrimEnd',
    // (not Replace: FileInfo.Replace swaps files)
    'Substring', 'Split', 'Contains', 'StartsWith', 'EndsWith', 'IndexOf', 'LastIndexOf',
    'PadLeft', 'PadRight', 'Equals', 'CompareTo', 'GetType', 'ToShortDateString', 'ToLongDateString'
  ].map((m) => m.toLowerCase())
)

const SECRET_NAME =
  /(secret|token|passw|credential|api[ _-]?key|\bapi\b|\.env$|\.pem$|\.key$|\.pfx$|id_rsa|id_ed25519)/i

/** Absolute, lower-case Windows path; null for UNC paths (never in scope). */
function norm(p: string, base: string, home: string): string | null {
  let s = p.trim()
  if (s.startsWith('\\\\?\\') || s.startsWith('//?/')) s = s.slice(4)
  if (s === '~' || s.startsWith('~/') || s.startsWith('~\\')) s = home + s.slice(1)
  if (/^[\\/]{2}/.test(s)) return null
  return W.resolve(base, s).toLowerCase()
}

function under(abs: string, dir: string): boolean {
  if (dir.endsWith('\\')) return abs.startsWith(dir)
  return abs === dir || abs.startsWith(dir + '\\')
}

type Dirs = { home: string; work: string; extra: string[] }
function dirsOf(s: AgentScope): Dirs {
  const n = (d: string): string => W.resolve(d).toLowerCase()
  return { home: n(s.home), work: n(s.workDir), extra: s.extraDirs.map(n) }
}

/** The old profile names Windows keeps as junctions into AppData and the user folders. */
const JUNCTIONS = new Set([
  'application data', 'local settings', 'my documents', 'start menu', 'nethood', 'printhood', 'sendto',
  'templates', 'cookies', 'recent', 'my music', 'my pictures', 'my videos'
])
const secretSeg = (seg: string): boolean => seg === 'appdata' || seg.startsWith('.') || JUNCTIONS.has(seg)

/**
 * May the agent read this (normalized) path? `secret` places (AppData, dot folders, secret-looking
 * names, other users, short names, network paths) are never read, not even with "해줘"; `out` is
 * merely outside what the user named and can be allowed on the card.
 */
type Reach = 'ok' | 'out' | 'secret'
function reach(abs: string | null, d: Dirs): Reach {
  if (abs === null || /~\d/.test(abs)) return 'secret'
  if (under(abs, d.work)) return 'ok'
  if (SECRET_NAME.test(W.basename(abs))) return 'secret'
  // the user folder keeps its rules even when a drive or the folder itself was named aloud
  if (under(abs, d.home)) {
    if (abs === d.home) return 'ok'
    return abs.slice(d.home.length + 1).split('\\').some(secretSeg) ? 'secret' : 'ok'
  }
  if (under(abs, W.dirname(d.home))) return 'secret'
  return d.extra.some((x) => under(abs, x)) ? 'ok' : 'out'
}
const readDeny = (abs: string | null, d: Dirs): Deny | null => {
  const r = reach(abs, d)
  return r === 'ok' ? null : r === 'secret' ? block(SECRET_PLACE) : ask(OUT_OF_SCOPE)
}

/** A glob pattern must not climb out or walk into AppData or dot folders. */
function patternOk(pattern: string): boolean {
  const segs = pattern.toLowerCase().split(/[\\/]+/)
  return !segs.some((seg) => seg === '..' || (seg !== '.' && secretSeg(seg)) || /appdata/.test(seg))
}

/** A recursive search from here would walk into AppData (home or above it). */
const coversAppData = (dir: string, d: Dirs): boolean => under(d.home + '\\appdata', dir)

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)

function judgeSearch(call: ToolCall, d: Dirs, s: AgentScope): Deny | null {
  const dir = norm(str(call.input.path) ?? s.workDir, s.workDir, s.home)
  const denied = readDeny(dir, d)
  if (denied) return denied
  if (call.tool === 'LS') return null
  if (call.tool === 'Grep') {
    const glob = str(call.input.glob)
    if (glob !== undefined && !patternOk(glob)) return block(OUT_OF_SCOPE)
    // ripgrep walks the whole tree: from the user folder that includes AppData
    return coversAppData(dir!, d) ? ask(OUT_OF_SCOPE) : null
  }
  const pattern = str(call.input.pattern) ?? ''
  if (/^([a-z]:|[\\/~])/i.test(pattern)) {
    const fixed = pattern.split(/[*?[{]/)[0]
    const bad = readDeny(norm(fixed, s.workDir, s.home), d)
    if (bad) return bad
  }
  if (!patternOk(pattern)) return block(OUT_OF_SCOPE)
  if (coversAppData(dir!, d) && /\*\*|[\\/]/.test(pattern)) return ask(OUT_OF_SCOPE)
  return null
}

/** Read-only commands the agent may run without asking (everything else asks). */
const READ_OK = new Set(
  (
    'get-childitem gci dir ls get-content gc cat type get-item gi get-itemproperty gp test-path ' +
    'resolve-path rvpa measure-object measure select-object select where-object where ? ' +
    'foreach-object foreach % sort-object sort group-object group format-table ft format-list fl ' +
    'format-wide fw out-string out-host select-string sls findstr tree get-filehash get-date ' +
    'get-location gl pwd echo write-output write write-host split-path join-path convertto-json ' +
    'convertfrom-json convertto-csv convertfrom-csv get-unique compare-object head tail wc grep ' +
    'stat file du basename dirname realpath cut cd sl set-location push-location pop-location ' +
    'nl printf get-psdrive if else elseif for while switch try catch finally in true false done fi esac'
  ).split(' ')
)
const RUNNERS = new Set(
  (
    'python python3 py pythonw node npx npm pnpm yarn pip pip3 bash sh zsh cmd powershell pwsh ' +
    'wscript cscript java javaw dotnet start-process saps start invoke-item ii invoke-command icm ' +
    'source . eval exec xargs env nohup command builtin rundll32 regsvr32 mshta msiexec'
  ).split(' ')
)
const DOWNLOAD = new Set(
  'curl wget invoke-webrequest iwr invoke-restmethod irm start-bitstransfer bitsadmin certutil'.split(' ')
)
/** bash words that only introduce the next command. */
const KEYWORDS = new Set(['do', 'then', 'else', 'elif', '!', 'time'])

/** `>` or `>>` outside quotes that writes a file (2>&1, >$null, >/dev/null and >nul write nothing). */
function hasRedirect(cmd: string): boolean {
  let quote: string | null = null
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i]
    if (quote) {
      if (c === quote) quote = null
      continue
    }
    if (c === "'" || c === '"') {
      quote = c
      continue
    }
    if (c !== '>') continue
    let j = i + 1
    if (cmd[j] === '>') j++
    if (cmd[j] === '&' && /\d/.test(cmd[j + 1] ?? '')) {
      i = j + 1
      continue
    }
    const rest = cmd.slice(j).trimStart()
    if (/^(\$null|\/dev\/null|nul)(?=$|[\s;|&)])/i.test(rest)) {
      i = j
      continue
    }
    return true
  }
  return false
}

const DOT_SEGMENT = /(^|[\s\\/'"=:])\.[A-Za-z0-9_-]/
const ABS_PATH = /[A-Za-z]:[\\/][^\s'"`;|&<>(){}]*/g
/** A dot folder or file as part of a path (`~/.ssh`, `…\.env`), not an extension like '.png'. */
const DOT_IN_PATH = /[\\/]\.[A-Za-z0-9_-]/
/** The argument of a match/replace operator or Select-String -Pattern: search text, not a path. */
const SEARCH_ARG = /-(?:[ci]?(?:not)?(?:match|like|replace|split)|pattern|simplematch)\s+('[^']*'|"[^"]*"|\S+)/gi
const JUNCTION_TEXT =
  /(^|[\s\\/'"])(application data|local settings|my documents|start menu|nethood|printhood|sendto)([\s\\/'"]|$)/i
/** A file name that looks like a secret (`token.txt`, `.env`, `id_rsa`), not a bare search word. */
const secretFile = (name: string): boolean =>
  SECRET_NAME.test(name) && (name.startsWith('.') || /\.[a-z0-9]+$/i.test(name) || /^id_(rsa|ed25519)/i.test(name))

/** The command without the work folder's own path, which lives under AppData itself. */
function withoutWork(cmd: string, d: Dirs): string {
  let out = cmd
  for (const form of [d.work, d.work.replace(/\\/g, '/')]) {
    for (let i = out.toLowerCase().indexOf(form); i !== -1; i = out.toLowerCase().indexOf(form)) {
      out = out.slice(0, i) + 'WORK' + out.slice(i + form.length)
    }
  }
  return out
}

const CD = new Set(['cd', 'sl', 'set-location', 'push-location', 'pushd', 'chdir'])
const FOREACH = new Set(['%', 'foreach', 'foreach-object'])
const RECURSIVE_FLAG = /^(-recurse|-r|-depth|--recursive|\/s)(:.*)?$/i
const unquote = (w: string): string => w.replace(/^['"]|['"]$/g, '')

/**
 * A word that names a file or folder (has a slash or starts with ~): it must stay in scope, with
 * no `..`, no wildcard in a folder part, and not be built from variables or expressions.
 */
type PathWord = { deny: Deny | null; root?: string }
function judgePathWord(raw: string, d: Dirs, s: AgentScope, cwd: string): PathWord {
  let w = unquote(raw).replace(/^-\w+:/, '')
  w = w.replace(/^\d?>>?/, '')
  if (/^(\/dev\/null|nul|\$null)$/i.test(w)) return { deny: null }
  if (!(w.startsWith('~') || w.startsWith('..') || /[\\/]/.test(w))) return { deny: null }
  const out = { deny: ask(OUT_OF_SCOPE) }
  if (/^[\\/]{2}/.test(w)) return out
  if (/[$({+@`]/.test(w)) return out
  const segs = w.split(/[\\/]+/)
  // .. always asks; where it lands may be a secret place (from the work folder it is AppData)
  if (segs.some((seg) => seg === '..' || seg.endsWith(':..'))) {
    const landed = /[*?[]/.test(w) ? null : norm(w, cwd, s.home)
    return reach(landed, d) === 'secret' ? { deny: block(SECRET_PLACE) } : out
  }
  const wild = segs.findIndex((seg) => /[*?[]/.test(seg))
  if (wild !== -1) {
    // a folder pattern may not start with a wildcard (it could match a dot folder) and nothing
    // right under the user folder or above may be a pattern (AppData, .ssh, the old junctions)
    if (segs.slice(wild, -1).some((seg) => /^[*?[]/.test(seg))) return out
    const parent = norm(segs.slice(0, wild).join('\\') || '.', cwd, s.home)
    if (parent === null || coversAppData(parent, d)) return out
  }
  const fixed = wild === -1 ? w : segs.slice(0, wild).join('\\') || '.'
  const root = norm(fixed, cwd, s.home)
  // a secret place named in a shell is blocked like the Read tool: "모두 해줘" must not open it
  return { deny: readDeny(root, d), root: root ?? undefined }
}

/**
 * Takes every `$( … )` out of a command (also inside "…", not inside '…'): what runs there is
 * judged as a command of its own, and the rest sees `$sub` in its place. null when unbalanced.
 */
function liftSubexpressions(cmd: string): { outer: string; inners: string[] } | null {
  const inners: string[] = []
  let outer = ''
  let single = false
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i]
    if (c === "'" && !single) single = !inDouble(cmd, i)
    else if (c === "'" && single) single = false
    if (single || c !== '$' || cmd[i + 1] !== '(') {
      outer += c
      continue
    }
    let depth = 1
    let q: string | null = null
    let j = i + 2
    for (; j < cmd.length && depth > 0; j++) {
      const k = cmd[j]
      if (q) {
        if (k === q) q = null
      } else if (k === '"' || k === "'") q = k
      else if (k === '(') depth++
      else if (k === ')') depth--
    }
    if (depth > 0) return null
    inners.push(cmd.slice(i + 2, j - 1))
    outer += '$sub'
    i = j - 1
  }
  return { outer, inners }
}

/** Is position i inside a "…" string (counting quotes before it, '…' strings skipped)? */
function inDouble(cmd: string, i: number): boolean {
  let dq = false
  let sq = false
  for (let k = 0; k < i; k++) {
    if (cmd[k] === '"' && !sq) dq = !dq
    else if (cmd[k] === "'" && !dq) sq = !sq
  }
  return dq
}

function judgeShell(cmd: string, d: Dirs, s: AgentScope, bashTool: boolean, depth = 0): Deny | null {
  // what runs inside $( ) is a command too: judge it, then the rest without it
  const lifted = liftSubexpressions(cmd)
  if (lifted === null || (lifted.inners.length > 0 && depth >= 3)) return ask(PROGRAM)
  for (const inner of lifted.inners) {
    const bad = judgeShell(inner, d, s, bashTool, depth + 1)
    if (bad) return bad
  }
  cmd = lifted.outer
  const base = classifyCommand('powershell', ['-Command', cmd])
  if (base.class === 'block') return block(base.reason ?? '막힌 명령')
  // secret places are blocked before anything else, even behind a variable or as a copy's source:
  // "모두 해줘" never opens them. Search text (-match '\.jpg$', -Pattern 'start menu') is no path.
  const text = withoutWork(cmd.replace(SEARCH_ARG, ' '), d)
  if (/appdata/i.test(text) || DOT_IN_PATH.test(text) || JUNCTION_TEXT.test(text)) return block(SECRET_PLACE)
  const moves = /(^|[\s;|&(])(cd|sl|chdir|set-location|push-location|pushd)\s/i.test(cmd)
  for (const tok of text.split(/[\s'"`;|,()=<>]+/)) {
    // inside the work folder any name may be read (as with the Read tool)
    if (tok.startsWith('WORK')) continue
    // a wildcard in the name ("-Filter *.key") names no one file
    const last = tok.split(/[\\/]/).pop() ?? ''
    if (!/[*?[]/.test(last) && secretFile(last)) return block(SECRET_PLACE)
    // after a cd, .. is judged below where the cd went
    if (moves && tok.includes('..')) continue
    const p = judgePathWord(tok, d, s, s.workDir)
    if (p.deny?.class === 'block') return p.deny
  }
  if (base.class === 'ask') return ask(base.reason ?? '시스템 명령')
  // other places a command hides inside a string (here-strings, ${ }, backticks) are not judged
  if (/\$\{|@["']/.test(cmd) || cmd.includes('`')) return ask(PROGRAM)
  // the call operator and dot-sourcing run whatever follows, even a quoted name or a variable
  const ops = cmd.replace(/&&/g, '').replace(/\d?>&\d/g, '')
  if (ops.includes('&') || /(^|[;|{(\n])\s*\.\s+[^\s.]/.test(cmd)) return ask(PROGRAM)
  if (/\$env:|\$\{env:|%[A-Za-z_][\w()]*%/i.test(cmd)) return ask(OUT_OF_SCOPE)
  // environment, registry and other non-file drives
  if (/(^|[\s'"(,=])(env|hk[a-z]{1,3}|cert|variable|function|wsman|registry)::?/i.test(cmd)) return ask(OUT_OF_SCOPE)
  if (bashTool && /\$\{?[A-Z_][A-Z0-9_]*/.test(cmd)) return ask(OUT_OF_SCOPE)
  if (hasRedirect(cmd)) return ask(FILE_CHANGE)
  if (DOT_SEGMENT.test(text)) return ask(OUT_OF_SCOPE)
  for (const m of cmd.matchAll(ABS_PATH)) {
    if (/[{$]/.test(cmd[m.index! + m[0].length] ?? '')) return ask(OUT_OF_SCOPE)
    const bad = readDeny(norm(m[0], s.workDir, s.home), d)
    if (bad) return bad
  }
  if (/(^|[\s'"(,=])(\\\\|\/\/)[^\s\\/]/.test(cmd)) return ask(OUT_OF_SCOPE)
  // .NET method calls ($f.MoveTo(…), $x.Delete(), $t::Delete(…), $_.'Delete'()) and property writes change things
  // (string and formatting methods that only read are fine: $_.LastWriteTime.ToString('yyyy-MM-dd'))
  const methods = [...cmd.matchAll(/\.\s*([A-Za-z_]\w*)\s*\(/g)].map((m) => m[1].toLowerCase())
  if (
    methods.some((m) => !READ_METHODS.has(m)) ||
    cmd.includes('::') ||
    /[\w)\]]\s*\.\s*['"$(]/.test(cmd) ||
    /-membername/i.test(cmd) ||
    /\$[\w:]+(\.\w+)+\s*[-+*/]?=(?!=)/.test(cmd)
  ) {
    return ask(PROGRAM)
  }
  const pieces = scriptPieces(cmd)
  const all = pieces.flat()
  let cd = false
  let recursive = false
  let homeRoot = false
  // relative words resolve where the last cd went
  let cwd = s.workDir
  for (const piece of pieces) {
    const words = [...piece]
    while (words.length > 0 && KEYWORDS.has(words[0].toLowerCase())) words.shift()
    if (words.length === 0) continue
    for (const raw of words) {
      const p = judgePathWord(raw, d, s, cwd)
      if (p.deny) return p.deny
      if (p.root !== undefined && coversAppData(p.root, d)) homeRoot = true
      // a secret-looking file named in the command (the Read tool refuses the same file)
      const last = unquote(raw).split(/[\\/]/).pop() ?? ''
      const inWork = p.root !== undefined && under(p.root, d.work)
      if (!raw.startsWith('-') && !inWork && SECRET_NAME.test(last)) return ask(OUT_OF_SCOPE)
      if (RECURSIVE_FLAG.test(raw)) recursive = true
    }
    const w = unquote(words[0])
    if (/[\\/]/.test(w) || /\.(ps1|psm1|bat|cmd|exe|com|py|pyw|js|mjs|cjs|vbs|sh)$/i.test(w)) return ask(SCRIPT)
    // bash runs a quoted word or a variable in command position
    if (bashTool && /^['"$]/.test(words[0])) return ask(PROGRAM)
    // variables, strings, numbers, operators, and properties of what came before: "(…).Count"
    if (w === '' || /^[$'"\d-]/.test(words[0]) || /^\.[A-Za-z_]/.test(w)) continue
    if (w.startsWith('[')) return ask(PROGRAM)
    const name = w.toLowerCase().replace(/\.exe$/, '')
    if (RUNNERS.has(name)) return ask(SCRIPT)
    if (DOWNLOAD.has(name)) return ask('내려받기')
    if (!READ_OK.has(name)) return ask(PROGRAM)
    // "% Delete": ForEach-Object calls a member by name
    if (FOREACH.has(name) && words.length > 1 && !/^-(process|begin|end)$/i.test(words[1])) return ask(PROGRAM)
    if (name === 'sort' && words.some((x) => /^(-o|--output)/.test(x))) return ask(FILE_CHANGE)
    if (name === 'tree' || name === 'du') recursive = true
    if (name === 'pop-location' || name === 'popd') return ask(OUT_OF_SCOPE)
    if (CD.has(name)) {
      cd = true
      const target = words.slice(1).find((x) => !x.startsWith('-'))
      // bash "cd" alone goes home; PowerShell's stays
      if (target === undefined) {
        if (bashTool) return ask(OUT_OF_SCOPE)
        continue
      }
      const t = unquote(target)
      if (/[*?[]/.test(t)) return ask(OUT_OF_SCOPE)
      const abs = norm(t, cwd, s.home)
      const into = readDeny(abs, d)
      if (into) return into
      if (coversAppData(abs!, d)) return ask(OUT_OF_SCOPE)
      cwd = abs!
    }
  }
  // the user folder (or above) as the start of a pipe or with hidden items: objects flow on to
  // commands that cannot be followed ("… | Where-Object Name -like '?ssh' | Get-Content")
  if (homeRoot && (pieces.length > 1 || /-fo(rce?)?\b|-hid/i.test(cmd))) return ask(OUT_OF_SCOPE)
  if (recursive) {
    // a walk from the user folder or above goes through AppData; after cd, "." is somewhere else
    if (cd) return ask(OUT_OF_SCOPE)
    for (const raw of all) {
      const w = unquote(raw)
      if (!(w.startsWith('~') || /^[a-z]:/i.test(w))) continue
      const abs = norm(w, s.workDir, s.home)
      if (abs === null || coversAppData(abs, d)) return ask(OUT_OF_SCOPE)
    }
  }
  return null
}

/** Haru's own notify port, a router, a NAS: the agent only reads the public web. */
function privateHost(url: URL): boolean {
  const h = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (h.includes(':')) return true // IPv6 literal
  if (!h.includes('.')) return true
  if (/(^|\.)(localhost|local|lan|internal|home\.arpa)$/.test(h)) return true
  const ip = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/)
  if (!ip) return false
  const [a, b] = [Number(ip[1]), Number(ip[2])]
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a >= 224
  )
}

function judgeFetch(raw: string): Deny | null {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return block('잘못된 주소')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return block('웹 주소가 아님')
  return privateHost(url) ? block('내부 주소') : null
}

function judge(call: ToolCall, s: AgentScope): Deny | null {
  const d = dirsOf(s)
  const { tool, input } = call
  switch (tool) {
    case 'Read':
      return readDeny(norm(str(input.file_path) ?? '', s.workDir, s.home), d)
    case 'Glob':
    case 'Grep':
    case 'LS':
      return judgeSearch(call, d, s)
    case 'Write':
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit': {
      const p = norm(str(input.file_path) ?? str(input.notebook_path) ?? '', s.workDir, s.home)
      return p !== null && !/~\d/.test(p) && under(p, d.work) ? null : ask(FILE_CHANGE)
    }
    case 'Bash':
    case 'PowerShell':
      return judgeShell(str(input.command) ?? '', d, s, tool === 'Bash')
    case 'WebSearch':
    case 'TodoWrite':
      return null
    case 'WebFetch':
      return judgeFetch(str(input.url) ?? '')
    default:
      return block('쓸 수 없는 도구')
  }
}

/** What the card shows after the reason. */
function summary(call: ToolCall): string {
  const i = call.input
  const text =
    str(i.command) ?? str(i.file_path) ?? str(i.notebook_path) ?? str(i.url) ?? str(i.path) ?? str(i.pattern) ?? call.tool
  return text.replace(/\s+/g, ' ').trim()
}

const PATH_KEYS = new Set(['file_path', 'notebook_path', 'path'])
const IGNORED_KEYS = new Set(['description', 'timeout'])

/** Tool name + input with sorted keys and normalized paths: what "해줘" allows. */
export function callKey(call: ToolCall): string {
  const sorted = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sorted)
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>
      return Object.fromEntries(Object.keys(o).sort().map((k) => [k, sorted(o[k])]))
    }
    return v
  }
  const input: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(call.input)) {
    if (IGNORED_KEYS.has(k)) continue
    input[k] = PATH_KEYS.has(k) && typeof v === 'string' ? W.normalize(v).toLowerCase() : v
  }
  return JSON.stringify([call.tool, sorted(input)])
}

export function judgeToolCall(call: ToolCall, scope: AgentScope): AgentVerdict {
  const d = judge(call, scope)
  if (d === null) return ALLOW
  if (d.class === 'ask' && scope.approved.includes(callKey(call))) return ALLOW
  const label = `${d.reason}: ${summary(call)}`
  return { decision: 'deny', ...d, label: label.length > 80 ? `${label.slice(0, 79)}…` : label }
}
