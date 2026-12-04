import Anthropic from '@anthropic-ai/sdk'
import type { AiContext, AiResult, AiSource, ExecIntent, Interpreter } from './types'

export const MODEL = 'claude-haiku-5-5'
/** web_search_20260209 is not listed for Haiku 5.5; the basic version is. Checked live in Task 5. */
export const WEB_SEARCH_TOOL = 'web_search_20250305' as const
export const AI_TIMEOUT_MS = 15_000
const MAX_TOKENS = 1024
/**
 * Thinking off (Haiku 5.5 allows it at effort high or below). Even at effort low it spent up to
 * ~350 thinking tokens on a one-tool pick, most of the wait. Revert this one line to turn it back on.
 */
const THINKING: Anthropic.Messages.ThinkingConfigParam = { type: 'disabled' }
const MAX_SOURCES = 3
const UNKNOWN_REPLY = '모르겠음'

const PROJECT_TOOLS = [
  'openProject',
  'startServer',
  'stopServer',
  'restartServer',
  'showLogs',
  'runTests',
  'runBuild',
  'showTestLogs',
  'stopTests'
] as const
type ProjectTool = (typeof PROJECT_TOOLS)[number]

const PROJECT_TOOL_TEXT: Record<ProjectTool, string> = {
  openProject: '프로젝트를 VS Code로 연다.',
  startServer: '프로젝트의 개발 서버를 켠다.',
  stopServer: '하루가 켠 프로젝트의 개발 서버를 끈다.',
  restartServer: '프로젝트의 개발 서버를 다시 켠다.',
  showLogs: '프로젝트 개발 서버의 최근 로그를 보여 준다.',
  runTests: '프로젝트의 테스트를 돌린다.',
  runBuild: '프로젝트를 빌드한다.',
  showTestLogs: '프로젝트의 테스트·빌드 로그를 보여 준다.',
  stopTests: '돌고 있는 프로젝트의 테스트·빌드를 멈춘다.'
}

const SPOKEN_NAME = {
  type: 'string',
  description: '사용자가 실제로 말한 이름 그대로(예: "디코"). 정식 이름으로 바꾸지 말 것.'
}

function tool(
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required: string[]
): Anthropic.Messages.Tool {
  return {
    name,
    description,
    strict: true,
    input_schema: { type: 'object', properties, required, additionalProperties: false }
  }
}

export function buildTools(input: AiContext): Anthropic.Messages.ToolUnion[] {
  const ctx = { apps: [...new Set(input.apps)], projects: [...new Set(input.projects)] }
  // Strict tool schemas reject minimum/maximum; toIntent checks the range instead.
  const port = { port: { type: 'integer', description: '포트 번호(1~65535)' } }
  const tools: Anthropic.Messages.ToolUnion[] = []
  if (ctx.apps.length > 0) {
    tools.push(
      tool(
        'launchApp',
        '앱을 켠다. app은 목록에 있는 바로가기 이름 중 하나.',
        { app: { type: 'string', enum: ctx.apps }, spokenName: SPOKEN_NAME },
        ['app', 'spokenName']
      )
    )
  }
  tools.push(
    tool('checkPort', '포트를 어떤 프로그램이 쓰는지 확인한다.', port, ['port']),
    tool('killPort', '포트를 쓰는 프로그램을 끈다(사용자에게 확인을 받는다).', port, ['port'])
  )
  for (const name of PROJECT_TOOLS) {
    const props: Record<string, unknown> =
      ctx.projects.length > 0
        ? {
            project: {
              type: 'string',
              enum: ctx.projects,
              description: '말한 프로젝트. 말하지 않았으면 빼면 지금 작업 중인 프로젝트가 된다.'
            },
            spokenName: SPOKEN_NAME
          }
        : {}
    tools.push(tool(name, PROJECT_TOOL_TEXT[name], props, []))
  }
  tools.push(tool('showClaude', 'Claude 데스크톱 앱 창을 앞으로 가져온다.', {}, []))
  tools.push({ type: WEB_SEARCH_TOOL, name: 'web_search', max_uses: 2 })
  return tools
}

export function systemPrompt(): string {
  return [
    '너는 Windows 화면 구석에 사는 음성 비서 "하루"의 해석기다. 사용자가 한국어로 한 말(음성 인식 결과라 오타가 있을 수 있다)을 받는다.',
    '1) 하루가 할 수 있는 일(도구)이면 도구 하나를 골라 호출한다. 앱·프로젝트 이름은 도구에 주어진 목록에서만 고른다.',
    `2) 맞는 이름이 목록에 없거나 무엇을 하라는지 모르겠으면 도구를 고르지 말고 정확히 "${UNKNOWN_REPLY}"라고만 답한다. 비슷한 것을 억지로 고르지 않는다.`,
    '3) spokenName에는 사용자가 실제로 말한 이름을 그대로 넣는다(예: "디코 켜줘" → spokenName "디코").',
    '4) 질문이면 필요할 때 웹 검색을 하고, 한국어로 핵심만 2~4줄로 답한다. 인사말이나 군더더기는 쓰지 않는다.',
    '5) 답에 실행할 명령어가 있으면 백틱(`…`)으로 감싼다.',
    // With thinking off a model can write a tool call as plain text; this keeps it in tool_use.
    '6) 도구를 쓸 때는 글로 쓰지 말고 반드시 도구를 호출한다. 답에 XML 태그나 도구 호출 형식을 쓰지 않는다.'
  ].join('\n')
}

const isPort = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 65535

function spoken(input: Record<string, unknown>): { spokenName?: string } {
  const s = input.spokenName
  return typeof s === 'string' && s.trim() !== '' ? { spokenName: s.trim() } : {}
}

/** Re-check what the model chose: a name outside the lists or a bad port is never run. */
function toIntent(block: Anthropic.Messages.ToolUseBlock, ctx: AiContext): AiResult {
  const input = (block.input ?? {}) as Record<string, unknown>
  const unknown: AiResult = { kind: 'unknown' }
  switch (block.name) {
    case 'launchApp': {
      const app = input.app
      if (typeof app !== 'string' || !ctx.apps.includes(app)) return unknown
      return { kind: 'intent', intent: { kind: 'launchApp', app }, ...spoken(input) }
    }
    case 'checkPort':
    case 'killPort':
      if (!isPort(input.port)) return unknown
      return { kind: 'intent', intent: { kind: block.name, port: input.port } }
    case 'showClaude':
      return { kind: 'intent', intent: { kind: 'showClaude' } }
    default: {
      if (!(PROJECT_TOOLS as readonly string[]).includes(block.name)) return unknown
      const kind = block.name as ProjectTool
      const project = input.project
      if (project === undefined) return { kind: 'intent', intent: { kind } }
      if (typeof project !== 'string' || !ctx.projects.includes(project)) return unknown
      const intent: ExecIntent = { kind, project }
      return { kind: 'intent', intent, ...spoken(input) }
    }
  }
}

function sourcesOf(content: Anthropic.Messages.ContentBlock[]): AiSource[] {
  const out: AiSource[] = []
  for (const b of content) {
    if (b.type !== 'web_search_tool_result' || !Array.isArray(b.content)) continue
    for (const r of b.content) {
      let u: URL
      try {
        u = new URL(r.url)
      } catch {
        continue
      }
      if (u.protocol !== 'http:' && u.protocol !== 'https:') continue
      if (out.some((s) => s.host === u.hostname)) continue
      if (out.length >= MAX_SOURCES) return out
      out.push({ host: u.hostname, url: r.url })
    }
  }
  return out
}

/**
 * The first command in backticks (a ``` fence or an inline `span`), or null. An inline span
 * needs a space: the model also backticks single words like `5173` or `server.port`, and
 * copying just the port is not what the copy button is for.
 */
function firstCommand(text: string): string | null {
  const re = /```[^\n`]*\n([\s\S]*?)```|`([^`\n]+)`/g
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const cmd = (m[1] ?? m[2]).trim()
    if (cmd !== '' && (m[1] !== undefined || /\s/.test(cmd))) return cmd
  }
  return null
}

export function parseResponse(msg: Anthropic.Message, ctx: AiContext, text: string): AiResult {
  // A refused reply, or a tool call cut off by max_tokens (its input may be partial or empty,
  // and `{}` is a valid "current project" call), is never acted on.
  if (msg.stop_reason === 'refusal') return { kind: 'unknown' }
  const use = msg.content.find((b): b is Anthropic.Messages.ToolUseBlock => b.type === 'tool_use')
  if (use) return msg.stop_reason === 'max_tokens' ? { kind: 'unknown' } : toIntent(use, ctx)
  const answer = msg.content
    .filter((b): b is Anthropic.Messages.TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('')
    .trim()
  if (answer === '' || answer.replace(/[.\s]/g, '') === UNKNOWN_REPLY) return { kind: 'unknown' }
  const cmd = firstCommand(answer)
  return {
    kind: 'answer',
    title: text,
    text: answer,
    copyText: cmd ?? answer,
    command: cmd !== null,
    sources: sourcesOf(msg.content)
  }
}

export function createClaudeInterpreter(make: () => Pick<Anthropic, 'messages'>): Interpreter {
  let client: Pick<Anthropic, 'messages'> | null = null
  return {
    async interpret(text: string, ctx: AiContext): Promise<AiResult> {
      try {
        client ??= make()
      } catch {
        return { kind: 'error', reason: 'noKey' }
      }
      const tools = buildTools(ctx)
      // The breakpoint on the system block caches tools + system (they render first). 1h, not 5m:
      // spoken commands are often more than five minutes apart.
      const system: Anthropic.Messages.TextBlockParam[] = [
        { type: 'text', text: systemPrompt(), cache_control: { type: 'ephemeral', ttl: '1h' } }
      ]
      const messages: Anthropic.MessageParam[] = [{ role: 'user', content: text }]
      try {
        for (let attempt = 0; attempt < 2; attempt++) {
          const started = Date.now()
          const msg = await client.messages.create(
            {
              model: MODEL,
              max_tokens: MAX_TOKENS,
              output_config: { effort: 'low' },
              thinking: THINKING,
              system,
              tools,
              messages
            },
            // No SDK retries: on a dead network Haru must answer within one timeout, not three.
            { timeout: AI_TIMEOUT_MS, maxRetries: 0 }
          )
          console.log('[haru] ai', `${Date.now() - started}ms`, msg.usage)
          if (msg.stop_reason !== 'pause_turn') return parseResponse(msg, ctx, text)
          // A long server-side search paused; sending its content back lets the server resume.
          messages.push({ role: 'assistant', content: msg.content })
        }
        return { kind: 'error', reason: 'failed', detail: 'paused twice' }
      } catch (e) {
        // No credentials at all surfaces at request time (CredentialsError), a bad key as a 401.
        if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.CredentialsError) {
          return { kind: 'error', reason: 'noKey' }
        }
        return { kind: 'error', reason: 'failed', detail: e instanceof Error ? e.message : String(e) }
      }
    }
  }
}
