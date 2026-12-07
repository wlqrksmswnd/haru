import path from 'node:path'
import { classifyCommand, scriptPieces } from '../safety/policy'

/**
 * Stage 3.5-5: Haru judges every tool call of the background agent (claude -p) through a
 * PreToolUse hook. Anything not listed here is refused. The agent never asks the user: an `ask`
 * call is refused and shown on the result card, where "해줘" lets that exact call through once.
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
const FILE_CHANGE = '파일 바꾸기'
const SCRIPT = '스크립트 실행'
const PROGRAM = '프로그램 실행'

// .NET methods that only read or format a value
const READ_METHODS = new Set(
  [
    'ToString', 'ToLower', 'ToUpper', 'ToLowerInvariant', 'ToUpperInvariant', 'Trim', 'TrimStart', 'TrimEnd',
    'Substring', 'Split', 'Replace', 'Contains', 'StartsWith', 'EndsWith', 'IndexOf', 'LastIndexOf',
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

/** May the agent read this (normalized) path? */
function readable(abs: string | null, d: Dirs): boolean {
  if (abs === null || /~\d/.test(abs)) return false
  if (under(abs, d.work)) return true
  if (SECRET_NAME.test(W.basename(abs))) return false
  if (d.extra.some((x) => under(abs, x))) return true
  if (!under(abs, d.home) || abs === d.home) return abs === d.home
  const rel = abs.slice(d.home.length + 1).split('\\')
  return !rel.some((seg) => seg === 'appdata' || seg.startsWith('.'))
}

/** A glob pattern must not climb out or walk into AppData or dot folders. */
function patternOk(pattern: string): boolean {
  const segs = pattern.split(/[\\/]+/)
  return !segs.some((seg) => seg === '..' || (seg.startsWith('.') && seg !== '.') || /appdata/i.test(seg))
}

/** A recursive search from here would walk into AppData (home or above it). */
const coversAppData = (dir: string, d: Dirs): boolean => under(d.home + '\\appdata', dir)

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)

function judgeSearch(call: ToolCall, d: Dirs, s: AgentScope): Deny | null {
  const dir = norm(str(call.input.path) ?? s.workDir, s.workDir, s.home)
  if (!readable(dir, d)) return ask(OUT_OF_SCOPE)
  if (call.tool === 'LS') return null
  if (call.tool === 'Grep') {
    const glob = str(call.input.glob)
    if (glob !== undefined && !patternOk(glob)) return ask(OUT_OF_SCOPE)
    // ripgrep walks the whole tree: from the user folder that includes AppData
    return coversAppData(dir!, d) ? ask(OUT_OF_SCOPE) : null
  }
  const pattern = str(call.input.pattern) ?? ''
  if (/^([a-z]:|[\\/~])/i.test(pattern)) {
    const fixed = pattern.split(/[*?[{]/)[0]
    if (!readable(norm(fixed, s.workDir, s.home), d)) return ask(OUT_OF_SCOPE)
  }
  if (!patternOk(pattern)) return ask(OUT_OF_SCOPE)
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
    'stat file du basename dirname realpath uniq cut cd sl set-location push-location pop-location ' +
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
    if (/^(\$null|\/dev\/null|nul)(\W|$)/i.test(rest)) {
      i = j
      continue
    }
    return true
  }
  return false
}

const DOT_SEGMENT = /(^|[\s\\/'"=:])\.[A-Za-z0-9_-]/
const ABS_PATH = /[A-Za-z]:[\\/][^\s'"`;|&<>(){}]*/g

function judgeShell(cmd: string, d: Dirs, s: AgentScope): Deny | null {
  const base = classifyCommand('powershell', ['-Command', cmd])
  if (base.class === 'block') return block(base.reason ?? '막힌 명령')
  if (base.class === 'ask') return ask(base.reason ?? '시스템 명령')
  if (/\$env:|\$\{env:|%[A-Za-z_][\w()]*%/i.test(cmd)) return ask(OUT_OF_SCOPE)
  if (hasRedirect(cmd)) return ask(FILE_CHANGE)
  if (/appdata/i.test(cmd) || DOT_SEGMENT.test(cmd)) return ask(OUT_OF_SCOPE)
  for (const m of cmd.matchAll(ABS_PATH)) {
    if (!readable(norm(m[0], s.workDir, s.home), d)) return ask(OUT_OF_SCOPE)
  }
  if (/(^|[\s'"])\\\\[^\s\\]/.test(cmd)) return ask(OUT_OF_SCOPE)
  // .NET method calls ($f.MoveTo(…), $x.Delete()) and property writes change things
  // (string and formatting methods that only read are fine: $_.LastWriteTime.ToString('yyyy-MM-dd'))
  const methods = [...cmd.matchAll(/\.\s*([A-Za-z_]\w*)\s*\(/g)].map((m) => m[1].toLowerCase())
  if (cmd.includes('`') || methods.some((m) => !READ_METHODS.has(m)) || /\$[\w:]+(\.\w+)+\s*[-+*/]?=(?!=)/.test(cmd)) {
    return ask(PROGRAM)
  }
  for (const piece of scriptPieces(cmd)) {
    const words = [...piece]
    while (words.length > 0 && KEYWORDS.has(words[0].toLowerCase())) words.shift()
    if (words.length === 0) continue
    // a quoted word in command position can be a program run with `& "…"`
    const w = words[0].replace(/^['"]|['"]$/g, '')
    if (/[\\/]/.test(w) || /\.(ps1|psm1|bat|cmd|exe|com|py|pyw|js|mjs|cjs|vbs|sh)$/i.test(w)) return ask(SCRIPT)
    // variables, strings, numbers, operators, and properties of what came before: "(…).Count"
    if (w === '' || /^[$'"\d-]/.test(words[0]) || /^\.[A-Za-z_]/.test(w)) continue
    if (w.startsWith('[')) return ask(PROGRAM)
    const name = w.toLowerCase().replace(/\.exe$/, '')
    if (RUNNERS.has(name)) return ask(SCRIPT)
    if (DOWNLOAD.has(name)) return ask('내려받기')
    if (!READ_OK.has(name)) return ask(PROGRAM)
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
      return readable(norm(str(input.file_path) ?? '', s.workDir, s.home), d) ? null : ask(OUT_OF_SCOPE)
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
      return judgeShell(str(input.command) ?? '', d, s)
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
