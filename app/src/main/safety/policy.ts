import type { Presentation, ToolOutcome } from '../commands/types'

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
  'remove-itemproperty'
])
put(ASK, '프로세스 종료', ['taskkill', 'stop-process', 'kill', 'spps'])
put(ASK, '파일 바꾸기', [
  'move-item',
  'mi',
  'move',
  'rename-item',
  'ren',
  'copy-item',
  'set-content',
  'add-content',
  'out-file',
  'new-item'
])
put(ASK, '시스템 설정', ['set-itemproperty', 'new-itemproperty', 'reg', 'sc', 'net', 'set-executionpolicy'])

const RANK: Record<CommandClass, number> = { read: 0, ask: 1, block: 2 }
type Verdict = { class: CommandClass; reason?: string }

/** "C:\Windows\System32\shutdown.exe" → "shutdown". */
function bare(word: string): string {
  return word
    .replace(/^['"]|['"]$/g, '')
    .split(/[\\/]/)
    .pop()!
    .toLowerCase()
    .replace(/\.(exe|com|cmd|bat)$/, '')
}

const SHELLS_PS = new Set(['powershell', 'pwsh'])

/** The script a shell was given ("-Command …" / "/c …"), or null when it is not a shell call. */
function shellScript(name: string, args: string[]): string | null {
  if (SHELLS_PS.has(name)) {
    const i = args.findIndex((a) => /^-(c|command)$/i.test(a))
    return i >= 0 ? args.slice(i + 1).join(' ') : null
  }
  if (name === 'cmd') {
    const i = args.findIndex((a) => /^\/[ck]$/i.test(a))
    return i >= 0 ? args.slice(i + 1).join(' ') : null
  }
  return null
}

function judgeWords(words: string[]): Verdict {
  if (words.length === 0) return { class: 'read' }
  const name = bare(words[0])
  const args = words.slice(1)
  const inner = shellScript(name, args)
  if (inner !== null) return judgeScript(inner)
  if (name === 'format') {
    return /^[a-z]:/i.test(args[0] ?? '') ? { class: 'block', reason: '포맷' } : { class: 'read' }
  }
  if (name === 'start-process' || name === 'start' || name === 'saps') {
    return args.some((a, i) => /^-verb$/i.test(a) && /^runas$/i.test(args[i + 1] ?? ''))
      ? { class: 'ask', reason: '시스템 설정' }
      : { class: 'read' }
  }
  if (BLOCK[name]) return { class: 'block', reason: BLOCK[name] }
  if (ASK[name]) return { class: 'ask', reason: ASK[name] }
  return { class: 'read' }
}

function strongest(vs: Verdict[]): Verdict {
  return vs.reduce<Verdict>((a, b) => (RANK[b.class] > RANK[a.class] ? b : a), { class: 'read' })
}

/** Each command of a script (split on ; && || | & and new lines), judged by its first word. */
function judgeScript(script: string): Verdict {
  return strongest(
    script
      .split(/;|&&|\|\||\||\r?\n|(?<!^\s*)&(?=\s)/)
      .map((part) =>
        judgeWords(
          part
            .trim()
            .replace(/^[&.]\s+/, '')
            .split(/\s+/)
            .filter((w) => w !== '')
        )
      )
  )
}

export function classifyCommand(file: string, args: string[]): Verdict {
  return judgeWords([file, ...args])
}

/**
 * New tools ask through this: with safe mode on a confirm card (nothing runs yet), otherwise the
 * work runs at once. Confirm cards from before stage 3.5 do not go through here.
 */
export async function askOrRun(
  _risk: Risk,
  safeMode: boolean,
  prompt: Presentation,
  run: () => Promise<Presentation | ToolOutcome>
): Promise<ToolOutcome> {
  if (safeMode) return { confirm: { prompt, run } }
  const r = await run()
  return 'present' in r || 'confirm' in r ? r : { present: r }
}
