import Anthropic from '@anthropic-ai/sdk'
import type { AiContext, AiResult, AiSource, AiUsage, ExecIntent, InterpretOptions, Interpreter } from './types'
import { HAIKU, SONNET, costOf } from './models'
import { relevantRules } from '../learn/rules'
import { bundleIntent, bundlesFor, bundleTools, nowText, type Bundle } from './toolBundles'

export const MODEL = HAIKU
/** web_search_20260209 is not listed for Haiku 5.5; the basic version is. Checked live in Task 5. */
export const WEB_SEARCH_TOOL = 'web_search_20250305' as const
/** Sonnet 5.5 takes the newer search (dynamic filtering; claude-api skill, 2026-12-06). */
const SONNET_WEB_SEARCH_TOOL = 'web_search_20260209' as const
export const AI_TIMEOUT_MS = 15_000
/** Sonnet thinks adaptively by default and answers more slowly. */
const SONNET_TIMEOUT_MS = 25_000
const MAX_TOKENS = 1024
const SONNET_MAX_TOKENS = 4096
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

const PROJECT_TEXT = '말한 프로젝트. 말하지 않았으면 빼면 지금 작업 중인 프로젝트가 된다.'
const SURE = {
  type: 'boolean',
  description: '사용자가 프로젝트 이름을 말했거나 지금 프로젝트면 true, 설명만 듣고 골랐으면 false'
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

/** `bundles`: window/media/web/docker/file tools for this sentence (toolBundles.bundlesFor). */
export function buildTools(
  input: AiContext,
  model: string = MODEL,
  bundles: Bundle[] = []
): Anthropic.Messages.ToolUnion[] {
  const ctx = { apps: [...new Set(input.apps)], projects: [...new Set(input.projects)] }
  // Same text as before when there are no descriptions, so the cached prefix stays valid.
  const described = ctx.projects
    .filter((p) => input.descriptions?.[p])
    .map((p) => `${p}: ${input.descriptions![p]}`)
  const projectText =
    described.length > 0 ? `${PROJECT_TEXT} 프로젝트 설명: ${described.join(' / ')}` : PROJECT_TEXT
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
              description: projectText
            },
            spokenName: SPOKEN_NAME,
            sure: SURE
          }
        : {}
    // `sure` is required: strict tools allow at most 24 optional parameters across all tools
    // (the API refuses the whole request otherwise), and 9 tools × 3 optional would be 27.
    tools.push(tool(name, PROJECT_TOOL_TEXT[name], props, 'sure' in props ? ['sure'] : []))
  }
  tools.push(tool('showClaude', 'Claude 데스크톱 앱 창을 앞으로 가져온다.', {}, []))
  if (input.google) {
    // Every property required: strict tools allow only 24 optional ones across all tools.
    tools.push(
      tool(
        'addEvent',
        'Google 캘린더에 일정을 저장한다(사용자에게 확인을 받는다).',
        {
          title: {
            type: 'string',
            description: '일정 제목. 날짜·시각·"일정 잡아줘" 같은 말은 뺀다.'
          },
          date: { type: 'string', description: 'YYYY-MM-DD. 사용자 메시지 첫 줄의 오늘 날짜 기준.' },
          time: { type: 'string', description: 'HH:MM(24시간). 시각을 말하지 않았으면 빈 문자열.' }
        },
        ['title', 'date', 'time']
      ),
      tool(
        'showSchedule',
        '오늘이나 내일의 Google 캘린더 일정을 보여 준다.',
        { day: { type: 'string', enum: ['today', 'tomorrow'] } },
        ['day']
      ),
      tool('showMail', 'Gmail 기본 탭의 안 읽은 메일을 보여 준다.', {}, [])
    )
  }
  // Stage 3.5-5: open tasks have no fixed words, so this is a base tool (not strict: the strict
  // limits are taken by the base and bundle tools; toIntent checks the input).
  tools.push({
    name: 'delegate',
    description:
      '하루의 다른 도구로 한 번에 안 되는 여러 단계 일(파일 만들기·묶기·정리, 여러 웹 페이지를 찾아 비교·요약)만 뒤에서 맡긴다. 바로 답할 질문은 웹 검색으로 답하고, 앱·창·파일 찾기·폴더 열기는 그 도구를 쓴다. 여러 일을 잇는 말(…하고, …해서 보고서·표로 만들어줘)은 파일 찾기가 아니라 이것.',
    input_schema: {
      type: 'object',
      properties: {
        task: { type: 'string', description: '할 일 한 문장(사용자 말에 가깝게, 한국어)' },
        folders: {
          type: 'array',
          items: { type: 'string' },
          description: '사용자가 짚은 폴더 이름 그대로(예: 다운로드, 바탕 화면, D 드라이브, 하루시험)'
        }
      },
      required: ['task']
    }
  })
  // After the base tools: without bundles the prefix is the same as before
  tools.push(...bundleTools(bundles))
  // Stage 3.5-8: after the bundles, before web search, so a request without integrations is the
  // same bytes as before. Not strict (the strict limits are taken by the tools above).
  for (const i of input.integrations ?? []) tools.push(...i.tools)
  tools.push(
    model === SONNET
      ? { type: SONNET_WEB_SEARCH_TOOL, name: 'web_search', max_uses: 2 }
      : { type: WEB_SEARCH_TOOL, name: 'web_search', max_uses: 2 }
  )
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
    // PC check: a spoken command once went to web search and came back as an answer card.
    '6) 하루가 할 수 있는 일을 시키는 말이면 웹 검색하지 말고 도구를 호출한다.',
    `7) 프로젝트 이름 대신 하는 일로 말하면 설명 목록에서 가장 맞는 것을 고르고 sure를 false로 한다. 맞는 것이 없으면 "${UNKNOWN_REPLY}".`,
    '8) 일정을 넣으라는 말이면 addEvent를 쓴다. 날짜는 메시지 첫 줄의 오늘 날짜를 기준으로 계산한다.',
    '9) 메시지 앞에 "(사용자가 기억해 달라고 한 것)"이 있으면 그 내용과 맞게 고른다(예: 별명, 어떤 프로젝트를 말하는지).',
    '10) "하루"는 네 이름이지만, 목록에 같은 소리의 프로젝트·앱(예: Haru)이 있으면 "하루 열어줘"·"하루 서버 켜줘"의 하루는 그 이름이다. 영어 이름을 한글로 읽은 말(예: 패스믹스 → Path Mix)도 같은 이름으로 본다.',
    '11) 창·앱 끄기·볼륨·미디어·사이트·도커·파일·알림·지켜보기·루틴·일정 고치기·할 일 도구는 말과 관련 있을 때만 주어진다. 그 도구의 app·name에는 사용자가 말한 이름을 그대로 넣는다.',
    '12) 알림·루틴의 시각은 메시지 첫 줄의 지금 시각을 기준으로 한다. "10분 뒤에 서버 켜줘"처럼 나중에 명령을 하라는 말은 하루가 못 하니 모르겠음으로 답한다.',
    '13) 파일을 만들거나 묶기·정리하기, 여러 곳을 찾아 비교하기처럼 여러 단계가 필요한 일은 delegate로 맡긴다. 한 번에 답할 질문이나 다른 도구로 되는 일에는 쓰지 않는다.',
    '14) [이름]으로 시작하는 연동 도구는 사용자가 그 서비스를 말했을 때만 쓴다. 같은 일을 하는 연동 도구가 있으면 웹 검색보다 먼저 쓴다.'
  ].join('\n')
}

const DAY_MS = 86_400_000
/** A real YYYY-MM-DD within a year of today. */
function isEventDate(v: unknown, today: string): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const [y, m, d] = v.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  if (date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return false
  const t = Date.parse(`${today.slice(0, 10)}T00:00:00Z`)
  return Number.isFinite(t) && Math.abs(date.getTime() - t) <= 366 * DAY_MS
}
const isEventTime = (v: unknown): v is string =>
  v === '' || (typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v))

const isPort = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 65535

function spoken(input: Record<string, unknown>): { spokenName?: string } {
  const s = input.spokenName
  return typeof s === 'string' && s.trim() !== '' ? { spokenName: s.trim() } : {}
}

/** An integration tool the request carried → its call; the arguments are checked when it runs. */
function integrationIntent(block: Anthropic.Messages.ToolUseBlock, ctx: AiContext): AiResult {
  const unknown: AiResult = { kind: 'unknown' }
  const owner = (ctx.integrations ?? []).find((i) => Object.hasOwn(i.names, block.name))
  const input = block.input
  if (!owner || !input || typeof input !== 'object' || Array.isArray(input)) return unknown
  return {
    kind: 'intent',
    intent: {
      kind: 'integrationCall',
      integration: owner.name,
      tool: owner.names[block.name],
      args: input as Record<string, unknown>
    }
  }
}

/** Re-check what the model chose: a name outside the lists or a bad port is never run. */
function toIntent(block: Anthropic.Messages.ToolUseBlock, ctx: AiContext): AiResult {
  if (block.name.startsWith('x_')) return integrationIntent(block, ctx)
  const input = (block.input ?? {}) as Record<string, unknown>
  const unknown: AiResult = { kind: 'unknown' }
  const bundled = bundleIntent(block.name, input, new Date(ctx.now ?? Date.now()))
  if (bundled) return bundled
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
    case 'addEvent': {
      const title = typeof input.title === 'string' ? input.title.trim().slice(0, 60) : ''
      if (!ctx.google || title === '') return unknown
      if (!isEventDate(input.date, ctx.google.today) || !isEventTime(input.time)) return unknown
      const event = { title, date: input.date, time: input.time }
      return { kind: 'intent', intent: { kind: 'addEvent', event } }
    }
    case 'showSchedule':
      if (!ctx.google || (input.day !== 'today' && input.day !== 'tomorrow')) return unknown
      return { kind: 'intent', intent: { kind: 'showSchedule', day: input.day } }
    case 'showMail':
      return ctx.google ? { kind: 'intent', intent: { kind: 'showMail' } } : unknown
    case 'delegate': {
      const task = typeof input.task === 'string' ? input.task.trim().slice(0, 500) : ''
      if (task === '') return unknown
      const folders = (Array.isArray(input.folders) ? input.folders : [])
        .filter((f): f is string => typeof f === 'string' && f.trim() !== '')
        .map((f) => f.trim().slice(0, 100))
        .slice(0, 5)
      return { kind: 'intent', intent: { kind: 'delegate', task, folders } }
    }
    default: {
      if (!(PROJECT_TOOLS as readonly string[]).includes(block.name)) return unknown
      const kind = block.name as ProjectTool
      const project = input.project
      if (project === undefined) return { kind: 'intent', intent: { kind } }
      if (typeof project !== 'string' || !ctx.projects.includes(project)) return unknown
      const intent: ExecIntent = { kind, project }
      return {
        kind: 'intent',
        intent,
        ...spoken(input),
        ...(input.sure === false ? { unsure: true as const } : {})
      }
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
    async interpret(text: string, ctx: AiContext, opts: InterpretOptions = {}): Promise<AiResult> {
      try {
        client ??= make()
      } catch {
        return { kind: 'error', reason: 'noKey' }
      }
      const model = opts.model ?? MODEL
      const big = model !== MODEL
      const bundles = bundlesFor(text, ctx.google !== undefined, ctx.spotify === true)
      // The breakpoint on the system block caches tools + system (they render first). 1h, not 5m:
      // spoken commands are often more than five minutes apart.
      // Sonnet only on escalation, which is rare: a 1h write (2x) would cost more than the call.
      // 5 minutes (1.25x) still covers the same sentence said again (escalation ②).
      const system: Anthropic.Messages.TextBlockParam[] = [
        {
          type: 'text',
          text: systemPrompt(),
          cache_control: { type: 'ephemeral', ttl: big ? '5m' : '1h' }
        }
      ]
      // The date goes in the user turn, not the system prompt, so the cached prefix stays valid.
      // So are the remembered rules: they change, the cached prefix must not.
      const rules = relevantRules(text, ctx.rules ?? [])
      const remembered =
        rules.length > 0
          ? `(사용자가 기억해 달라고 한 것)\n${rules.map((r) => `- ${r}`).join('\n')}\n\n`
          : ''
      // Reminders and routines need the time; events only the day
      const stamp = bundles.includes('watch')
        ? `(지금: ${nowText(new Date(ctx.now ?? Date.now()))})\n`
        : ctx.google
          ? `(오늘: ${ctx.google.today})\n`
          : ''
      const content = remembered + stamp + text
      const started = Date.now()
      const usage: AiUsage = {
        model,
        ms: 0,
        usd: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheWrite: 0,
        cacheRead: 0,
        searches: 0
      }
      const done = (r: AiResult): AiResult => ({ ...r, usage: { ...usage, ms: Date.now() - started } })
      const api = client
      /** One request (with a paused search continued once); API errors are thrown. */
      const send = async (c: AiContext): Promise<AiResult> => {
        const tools = buildTools(c, model, bundles)
        const messages: Anthropic.MessageParam[] = [{ role: 'user', content }]
        for (let attempt = 0; attempt < 2; attempt++) {
          const msg = await api.messages.create(
            {
              model,
              max_tokens: big ? SONNET_MAX_TOKENS : MAX_TOKENS,
              output_config: { effort: 'low' },
              system,
              tools,
              // tool_choice is no part of the cached prefix (tools, system): the cache holds
              ...(opts.force ? { tool_choice: { type: 'tool' as const, name: opts.force } } : {}),
              messages
            },
            // No SDK retries: on a dead network Haru must answer within one timeout, not three.
            { timeout: big ? SONNET_TIMEOUT_MS : AI_TIMEOUT_MS, maxRetries: 0 }
          )
          const u = msg.usage
          usage.inputTokens += u.input_tokens
          usage.outputTokens += u.output_tokens
          usage.cacheWrite += u.cache_creation_input_tokens ?? 0
          usage.cacheRead += u.cache_read_input_tokens ?? 0
          usage.searches += u.server_tool_use?.web_search_requests ?? 0
          usage.usd += costOf(model, u)
          console.log('[haru] ai', model, `${Date.now() - started}ms`, u)
          if (msg.stop_reason !== 'pause_turn') return done(parseResponse(msg, c, text))
          // A long server-side search paused; sending its content back lets the server resume.
          messages.push({ role: 'assistant', content: msg.content })
        }
        return done({ kind: 'error', reason: 'failed', detail: 'paused twice' })
      }
      const carried = (ctx.integrations ?? []).filter((i) => i.tools.length > 0)
      try {
        try {
          return await send(ctx)
        } catch (e) {
          // A server's schema the API will not take refuses the whole request (400): once more
          // without the integration tools, so one odd server does not break every sentence.
          // Only a retry that went through names them (a 400 for another reason must not rest them).
          if (!(e instanceof Anthropic.BadRequestError) || carried.length === 0) throw e
          const r = await send({ ...ctx, integrations: undefined })
          return { ...r, rejectedIntegrations: carried.map((i) => i.name) }
        }
      } catch (e) {
        // No credentials at all surfaces at request time (CredentialsError), a bad key as a 401.
        if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.CredentialsError) {
          return { kind: 'error', reason: 'noKey' }
        }
        return done({
          kind: 'error',
          reason: 'failed',
          detail: e instanceof Error ? e.message : String(e)
        })
      }
    }
  }
}
