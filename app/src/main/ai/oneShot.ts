import Anthropic from '@anthropic-ai/sdk'
import { AI_TIMEOUT_MS, MODEL } from './claudeInterpreter'
import type { ProjectSource } from '../context/projectInfo'

/** One short call: system text + user text → one block of text, or null. Never throws. */
export type AskText = (system: string, user: string, maxTokens: number) => Promise<string | null>

/** `onNoKey` runs on every call that finds no usable key (no client, 401, no credentials). */
export function createAskText(
  make: () => Pick<Anthropic, 'messages'>,
  onNoKey?: () => void
): AskText {
  let client: Pick<Anthropic, 'messages'> | null = null
  return async (system, user, maxTokens) => {
    try {
      client ??= make()
    } catch {
      onNoKey?.()
      return null
    }
    try {
      const msg = await client.messages.create(
        {
          model: MODEL,
          max_tokens: maxTokens,
          output_config: { effort: 'low' },
          system,
          messages: [{ role: 'user', content: user }]
        },
        { timeout: AI_TIMEOUT_MS, maxRetries: 0 }
      )
      if (msg.stop_reason === 'refusal') return null
      const text = msg.content
        .filter((b): b is Anthropic.Messages.TextBlock => b.type === 'text')
        .map((b) => b.text)
        .join('')
        .trim()
      return text === '' ? null : text
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.CredentialsError) {
        onNoKey?.()
      } else {
        console.error('[haru] ai one-shot failed:', e instanceof Error ? e.message : e)
      }
      return null
    }
  }
}

const QUOTES = /^["'“”‘’]+|["'“”‘’]+$/g

/** The first non-empty line, without surrounding quotes, cut to `max` characters; null if none. */
export function firstLine(text: string, max: number): string | null {
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim().replace(QUOTES, '').trim()
    if (line !== '') return [...line].slice(0, max).join('')
  }
  return null
}

const FAILURE_SYSTEM =
  "개발자가 돌린 테스트·빌드가 실패했다. 아래 에러 줄을 보고 무엇이 왜 실패했는지 한국어 한 줄(40자 안팎)로만 말한다. 추측이면 '~인 듯'으로 끝낸다."
const FAILURE_MAX_LINES = 40
const FAILURE_MAX_CHARS = 3000

/** Only the error lines go out: the last 40 lines (where runners print errors and totals). */
export async function summarizeFailure(ask: AskText, lines: string[]): Promise<string | null> {
  const user = lines.slice(-FAILURE_MAX_LINES).join('\n').slice(-FAILURE_MAX_CHARS)
  const answer = await ask(FAILURE_SYSTEM, user, 150)
  return answer === null ? null : firstLine(answer, 80)
}

const DESCRIBE_SYSTEM =
  "개발자의 프로젝트 README 앞부분과 package.json 정보를 보고, 이 프로젝트가 무엇인지 한국어 한 줄(25자 안팎, 명사로 끝남, 예: '유튜브 플레이리스트 섞는 웹앱')로만 답한다."

/**
 * Without README text the package description is used as is (no AI); null = nothing to say.
 * undefined = the AI call failed (network, timeout, no key): not saved, tried again next start.
 * Paths are never sent.
 */
export async function describeProject(
  ask: AskText,
  src: ProjectSource
): Promise<string | null | undefined> {
  if (src.readme.length === 0) return src.description ?? null
  const user = [
    'README:',
    ...src.readme,
    ...(src.name ? [`package.json name: ${src.name}`] : []),
    ...(src.description ? [`package.json description: ${src.description}`] : [])
  ].join('\n')
  const answer = await ask(DESCRIBE_SYSTEM, user, 100)
  return answer === null ? undefined : firstLine(answer, 60)
}
