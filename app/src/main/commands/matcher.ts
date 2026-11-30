import { parseKoreanNumber } from './koreanNumber'
import type { Intent } from './types'

const YES = /^(응|어|네|예|넵|그래|좋아|맞아|웅)(\s*(그래|좋아|해|해줘))?$/
const NO = /^(아니|아니야|아냐|아뇨|싫어|취소|취소해|취소해줘|하지\s*마|그만|됐어)$/

function normalize(text: string): string {
  return text
    .trim()
    .replace(/[.?!]+$/, '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/(\d),(?=\d)/g, '$1') // Whisper writes "3,000"
}

function withProject<K extends 'startServer' | 'stopServer' | 'restartServer' | 'showLogs' | 'openProject'>(
  kind: K,
  project: string | undefined
): Extract<Intent, { kind: K }> {
  const p = project?.trim()
  return (p ? { kind, project: p } : { kind }) as Extract<Intent, { kind: K }>
}

function matchPort(t: string): Intent | null {
  const candidates = [t.match(/(\S+?)\s*번?\s*포트/)?.[1], t.match(/포트\s*(\S+)/)?.[1]]
  let port: number | null = null
  for (const c of candidates) {
    if (c === undefined) continue
    port = parseKoreanNumber(c)
    if (port !== null) break
  }
  if (port === null) return null
  return /(꺼|종료|죽|끝)/.test(t) ? { kind: 'killPort', port } : { kind: 'checkPort', port }
}

export function matchIntent(text: string): Intent | null {
  const t = normalize(text)
  if (!t) return null

  if (YES.test(t)) return { kind: 'confirm', yes: true }
  if (NO.test(t)) return { kind: 'confirm', yes: false }

  if (t.includes('포트')) {
    const port = matchPort(t)
    if (port) return port
  }

  const server = t.match(/^(?:(.*?)\s*)서버/)
  if (server) {
    const project = server[1]
    if (/(다시\s*켜|재시작|리스타트)/.test(t)) return withProject('restartServer', project)
    if (/(꺼|종료|중지|멈)/.test(t)) return withProject('stopServer', project)
    if (/(켜|실행|시작)/.test(t)) return withProject('startServer', project)
  }

  const logs = t.match(/^(?:(.*?)\s+)?로그(?:\s*(?:보여|보기|확인|줘|열어)|$)/)
  if (logs) return withProject('showLogs', logs[1]?.replace(/\s*서버$/, ''))

  const project = t.match(/^(?:(.+?)\s+)?프로젝트\s*열/)
  if (project) return withProject('openProject', project[1])

  const app = t.match(/^(.+?)\s*(켜|실행)/)
  if (app) return { kind: 'launchApp', app: app[1] }

  return null
}
