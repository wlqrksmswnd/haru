import type { Project } from '../src/main/context/projects'
import type { CachedTools, IntegrationSpec } from '../src/main/integrations/config'

/** Every case runs on Monday 2026-12-07 10:00 local time ("내일" = 12-08). */
export const NOW = new Date(2026, 11, 7, 10, 0, 0)
export const TODAY = '2026-12-07 월요일'

/** Start-menu shortcut names (empty .lnk files in a temp folder, found by the real findShortcut). */
export const APPS = [
  'Discord',
  'Google Chrome',
  'Steam',
  'Spotify',
  'Visual Studio Code',
  'KakaoTalk',
  'Notion',
  'Slack',
  'Figma',
  'Postman',
  'Docker Desktop',
  'Obsidian',
  '메모장'
]

export const PROJECT_ROOT = 'C:\\eval\\projects'
export const PROJECT_NAMES = [
  'Haru',
  'Addictionary',
  'bookdam',
  'claudeCodeTest',
  'enigma-game',
  'labprof',
  'my-ai-agent',
  'Path Mix',
  'scheduler'
]
export const PROJECTS: Project[] = PROJECT_NAMES.map((name) => ({
  name,
  path: `${PROJECT_ROOT}\\${name}`
}))
/**
 * Stage 3.5-8: two fake MCP integrations (both backed by eval/fixtures/fake-mcp.mjs) whose stored
 * tool list is the same three tools as that server's TOOLS (a test checks they match).
 */
export const FAKE_TOOLS: CachedTools['tools'] = [
  {
    name: 'get_weather',
    description: '도시의 날씨를 알려 줘요',
    inputSchema: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] },
    readOnlyHint: true
  },
  {
    name: 'create_note',
    description: '메모를 만들어요',
    inputSchema: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] }
  },
  {
    name: 'send_message',
    description: '메시지를 보내요',
    inputSchema: {
      type: 'object',
      properties: { to: { type: 'string' }, text: { type: 'string' } },
      required: ['to', 'text']
    }
  }
]
/** command/args are never spawned (the call is faked); the link to fake-mcp.mjs is the schema test. */
const fakeSpec = (name: string, label: string, words: string[]): IntegrationSpec => ({
  name,
  label,
  words,
  readOnlyTools: [],
  enabled: true,
  kind: 'stdio',
  command: 'node',
  args: ['eval/fixtures/fake-mcp.mjs'],
  env: {}
})
export const INTEGRATIONS: { spec: IntegrationSpec; tools: CachedTools['tools'] }[] = [
  { spec: fakeSpec('weather', '날씨', ['날씨']), tools: FAKE_TOOLS },
  { spec: fakeSpec('notes', '노트', ['노트', '메모']), tools: FAKE_TOOLS }
]

/** The project Haru last worked on: "서버 켜줘" with no name means this one. */
export const CURRENT_PROJECT = 'Haru'

/** The one-line descriptions Haru really made for these projects (2026-12-05). */
export const DESCRIPTIONS: Record<string, string> = {
  bookdam: '카카오 책 검색 기반 도서 리뷰 웹사이트',
  claudeCodeTest: 'React 기반 Vite 기본 템플릿으로 만든 테스트용 웹 프로젝트',
  'enigma-game': '간소화된 에니그마로 암호문을 해독하는 브라우저 퍼즐 웹사이트',
  labprof: 'Windows용 구글 로그인 유지 크롬 실행기',
  'my-ai-agent': '브라우저 확장 프로그램 개발용 WXT·React 시작 템플릿',
  'Path Mix': '패스 믹스: 시작 곡과 끝 곡 사이를 유사한 곡으로 잇는 플레이리스트 생성 웹앱',
  scheduler: '친구들과 되는 시간을 칠하는 일정 조율 웹앱'
}
