import type { Presentation, Tone, ToolOutcome } from '../commands/types'

/**
 * Safety (stage 3.5-1): which commands Haru (and later its agent) may run as they are, which
 * change something and are logged (and asked about by new tools), and which are never run.
 * Judged by the first word of each command, so "-Format" or a quoted "format" stays a read.
 */
export type Risk =
  | 'delete'
  | 'send'
  | 'purchase'
  | 'fileChange'
  | 'system'
  | 'pressButton'
  | 'integrationChange'

export type CommandClass = 'read' | 'ask' | 'block'

export const RISK_LABEL: Record<Risk, string> = {
  delete: '지우기',
  send: '보내기',
  purchase: '결제',
  fileChange: '파일 바꾸기',
  system: '시스템 명령',
  pressButton: '버튼 누르기',
  integrationChange: '연동 바꾸기'
}

/** docker sub-commands that stop or remove something (stage 3.5-2). */
const DOCKER_ASK = new Set(['stop', 'kill', 'rm', 'restart', 'rmi'])
const BLOCK: Record<string, string> = {}
const ASK: Record<string, string> = {}
const put = (table: Record<string, string>, reason: string, words: string[]): void =>
  words.forEach((w) => (table[w] = reason))

put(BLOCK, '포맷', ['format-volume', 'clear-disk', 'initialize-disk', 'diskpart'])
put(BLOCK, '종료·재시작', ['stop-computer', 'restart-computer', 'shutdown'])
put(BLOCK, '시스템 설정', ['bcdedit'])
put(BLOCK, '휴지통을 거치지 않는 지우기', [
  'remove-item',
  'ri',
  'rm',
  'rmdir',
  'rd',
  'del',
  'erase',
  'remove-itemproperty',
  'rp'
])
put(BLOCK, '휴지통 비우기', ['clear-recyclebin'])
put(BLOCK, '글로 된 명령 실행', ['iex', 'invoke-expression'])
put(ASK, '프로세스 종료', ['taskkill', 'stop-process', 'kill', 'spps'])
put(ASK, '파일 바꾸기', [
  'move-item',
  'mi',
  'move',
  'mv',
  'rename-item',
  'ren',
  'rni',
  'copy-item',
  'cp',
  'cpi',
  'copy',
  'set-content',
  'sc',
  'add-content',
  'ac',
  'clear-content',
  'clc',
  'out-file',
  'new-item',
  'ni'
])
put(ASK, '시스템 설정', [
  'set-itemproperty',
  'sp',
  'new-itemproperty',
  'reg',
  'net',
  'set-executionpolicy'
])

const RANK: Record<CommandClass, number> = { read: 0, ask: 1, block: 2 }
type Verdict = { class: CommandClass; reason?: string }
const READ: Verdict = { class: 'read' }

/** "C:\Windows\System32\shutdown.exe" → "shutdown". */
function bare(word: string): string {
  return word
    .replace(/^['"]|['"]$/g, '')
    .split(/[\\/]/)
    .pop()!
    .toLowerCase()
    .replace(/\.(exe|com|cmd|bat)$/, '')
}

/** [IO.File]::Delete(…), [System.IO.Directory]::Delete(…): a delete that skips the bin. */
const NET_DELETE = /^\[(system\.)?io\.(file|directory)\]::delete/i

/** PowerShell switches that take a value, so the script starts after it. */
const PS_VALUE_FLAGS = [
  'executionpolicy',
  'windowstyle',
  'outputformat',
  'inputformat',
  'configurationname',
  'psconsolefile',
  'version',
  'workingdirectory'
]
/** "-Com" is -Command in PowerShell 5.1 (any unambiguous prefix works). */
const isPrefixOf = (flag: string, name: string, min = 1): boolean =>
  flag.length >= min && name.startsWith(flag)

/** What powershell.exe would run: the script, 'encoded', 'file', or null for no script. */
function psScript(args: string[]): string | 'encoded' | 'file' | null {
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (!a.startsWith('-')) return args.slice(i).join(' ') // bare words are -Command
    const f = a.slice(1).toLowerCase()
    if (f === '') continue
    if (isPrefixOf(f, 'encodedcommand') || f === 'ec') return 'encoded'
    if (isPrefixOf(f, 'command')) return args.slice(i + 1).join(' ')
    if (isPrefixOf(f, 'file', 2)) return 'file'
    if (PS_VALUE_FLAGS.some((n) => isPrefixOf(f, n, 2))) i++
  }
  return null
}

function judgeWords(words: string[], shell: 'ps' | 'cmd'): Verdict {
  if (words.length === 0) return READ
  const name = bare(words[0])
  const args = words.slice(1)
  if (name === 'powershell' || name === 'pwsh') {
    const script = psScript(args)
    if (script === 'encoded') return { class: 'block', reason: '알 수 없게 감춘 명령' }
    if (script === 'file') return { class: 'ask', reason: '스크립트 실행' }
    return script === null ? READ : judgeScript(script, 'ps')
  }
  if (name === 'cmd') {
    const i = args.findIndex((a) => /^\/[ck]$/i.test(a))
    return i >= 0 ? judgeScript(args.slice(i + 1).join(' '), 'cmd') : READ
  }
  if (NET_DELETE.test(words[0])) return { class: 'block', reason: '휴지통을 거치지 않는 지우기' }
  if (name === 'format') {
    return args.some((a) => /^[a-z]:/i.test(a)) ? { class: 'block', reason: '포맷' } : READ
  }
  if (name === 'docker' && DOCKER_ASK.has(args[0]?.toLowerCase() ?? '')) {
    return { class: 'ask', reason: '컨테이너 끄기·지우기' }
  }
  if (name === 'git' && args[0]?.toLowerCase() === 'clean') {
    return { class: 'block', reason: '휴지통을 거치지 않는 지우기' }
  }
  if (name === 'start-process' || name === 'saps' || (name === 'start' && shell === 'ps')) {
    return judgeStart(args, shell)
  }
  // `sc` is Set-Content in PowerShell and the service tool in cmd: both change something.
  if (BLOCK[name]) return { class: 'block', reason: BLOCK[name] }
  if (ASK[name]) return { class: 'ask', reason: ASK[name] }
  return READ
}

/** Start-Process runs its target: judge that, and running as admin asks at least. */
function judgeStart(args: string[], shell: 'ps' | 'cmd'): Verdict {
  let target: string | undefined
  let argList: string[] = []
  let admin = false
  for (let i = 0; i < args.length; i++) {
    const a = args[i].toLowerCase()
    if (a === '-filepath') target = args[++i]
    else if (a === '-argumentlist') argList = (args[++i] ?? '').replace(/^['"]|['"]$/g, '').split(/[\s,]+/)
    else if (a === '-verb') admin = /^runas$/i.test(args[++i] ?? '')
    else if (a.startsWith('-')) i++
    else if (target === undefined) target = args[i]
  }
  const run = target ? judgeWords([target, ...argList], shell) : READ
  return admin ? strongest([run, { class: 'ask', reason: '시스템 설정' }]) : run
}

function strongest(vs: Verdict[]): Verdict {
  return vs.reduce<Verdict>((a, b) => (RANK[b.class] > RANK[a.class] ? b : a), READ)
}

/**
 * The commands in a script, outside quotes: split on ; | new lines, && ||, and the places a new
 * command can start inside one ({ } ( ) = — "$null = Remove-Item x", "% { ri $_ }"). In cmd every
 * & starts a command; in PowerShell a leading & or . only calls what follows.
 */
function pieces(script: string, shell: 'ps' | 'cmd'): string[][] {
  const out: string[][] = []
  let words: string[] = []
  let word = ''
  let quote: string | null = null
  const endWord = (): void => {
    if (word !== '') words.push(word)
    word = ''
  }
  const endPiece = (): void => {
    endWord()
    while (words.length > 0 && (words[0] === '&' || words[0] === '.')) words.shift()
    if (words.length > 0) out.push(words)
    words = []
  }
  for (let i = 0; i < script.length; i++) {
    const c = script[i]
    if (quote) {
      word += c
      if (c === quote) quote = null
      continue
    }
    if (c === "'" || c === '"') {
      quote = c
      word += c
    } else if (';|\r\n{}()='.includes(c) || (c === '&' && (shell === 'cmd' || script[i + 1] === '&'))) {
      endPiece()
      if (c === '&' && script[i + 1] === '&') i++
    } else if (/\s/.test(c)) {
      endWord()
    } else {
      word += c
    }
  }
  endPiece()
  return out
}

/** The words of each command in a PowerShell (or bash-like) script, outside quotes (stage 3.5-5). */
export function scriptPieces(script: string): string[][] {
  return pieces(script, 'ps')
}

function judgeScript(script: string, shell: 'ps' | 'cmd'): Verdict {
  return strongest(pieces(script, shell).map((words) => judgeWords(words, shell)))
}

export function classifyCommand(file: string, args: string[]): Verdict {
  return judgeWords([file, ...args], 'ps')
}

/** Files that run something when opened: a found file of these kinds is only shown in its folder. */
const RUNNABLE = new Set([
  'exe', 'com', 'scr', 'msi', 'msp', 'bat', 'cmd', 'ps1', 'psm1', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh',
  'hta', 'cpl', 'jar', 'lnk', 'url', 'pif', 'reg', 'appref-ms', 'application', 'msc', 'scf', 'inf',
  'py', 'pyw', 'chm', 'ws', 'wsc', 'sct', 'msix', 'msixbundle', 'appx', 'appxbundle', 'appinstaller',
  'settingcontent-ms', 'library-ms', 'search-ms', 'diagcab', 'xll', 'ps2', 'psd1', 'mst'
])
export function isRunnableFile(p: string): boolean {
  const name = p.split(/[\\/]/).pop() ?? ''
  const dot = name.lastIndexOf('.')
  return dot > 0 && RUNNABLE.has(name.slice(dot + 1).toLowerCase())
}

/** How a confirm card of that risk looks (docs/design-colors.md 3.4). */
const TONES: Partial<Record<Risk, Tone>> = { delete: 'danger', integrationChange: 'outward' }

/**
 * New tools ask through this: with safe mode on a confirm card (nothing runs yet), otherwise the
 * work runs at once. Confirm cards from before stage 3.5 do not go through here.
 */
export async function askOrRun(
  risk: Risk,
  safeMode: boolean,
  prompt: Presentation,
  run: () => Promise<Presentation | ToolOutcome>
): Promise<ToolOutcome> {
  if (safeMode) {
    const tone = TONES[risk]
    return { confirm: { prompt: tone && prompt.kind === 'card' ? { ...prompt, tone } : prompt, run } }
  }
  const r = await run()
  return 'present' in r || 'confirm' in r ? r : { present: r }
}
