/**
 * "다운로드 끝나면 알려줘", "이 창 닫히면 알려줘", "'배송 완료' 뜨면 알려줘" (stage 3.5-4).
 * Watched without the AI; the AI only reads the sentences these rules cannot.
 */
export type WatchSpec =
  | { kind: 'download' }
  | { kind: 'windowClosed'; reason: 'window' | 'task' }
  | { kind: 'text'; text: string }
  | { kind: 'build' }
  | { kind: 'claude' }
  | { kind: 'codex' }

const WHEN = /^(.*?)\s*(끝나|다\s*되|완료되|다\s*받아지|다\s*돌|닫히|뜨|나오|보이)면\s*(?:나한테\s*|저한테\s*)?(알려|말해)\s*(줘|주세요|줄래)?$/
const TASK = /(설치|업데이트|압축|내보내기|복사|변환|렌더링|인코딩)/
const TEXT_MAX = 40

function screenText(subject: string): string {
  const quoted = subject.match(/['"‘“]([^'"’”]+)['"’”]/)
  const raw = quoted
    ? quoted[1]
    : subject
        .replace(/^(이\s*)?(페이지|화면|창|사이트|탭)(에|에서)?\s*/, '')
        .replace(/(이라고|라고|이|가)$/, '')
  return raw.trim().slice(0, TEXT_MAX)
}

export function parseWatch(text: string): WatchSpec | null {
  const t = text.trim().replace(/[.?!~]+$/, '').trim().replace(/\s+/g, ' ')
  const m = t.match(WHEN)
  if (!m) return null
  const subject = m[1].trim()
  const verb = m[2].replace(/\s+/g, ' ')
  if (/^(뜨|나오|보이)$/.test(verb)) {
    const want = screenText(subject)
    return want ? { kind: 'text', text: want } : null
  }
  if (verb === '닫히') {
    if (/창/.test(subject)) return { kind: 'windowClosed', reason: 'window' }
    return TASK.test(subject) ? { kind: 'windowClosed', reason: 'task' } : null
  }
  if (verb === '다 받아지' || /(다운로드|다운|내려받|받는\s*거)/.test(subject)) return { kind: 'download' }
  if (/(빌드|테스트)/.test(subject)) return { kind: 'build' }
  if (/(클로드|claude)/i.test(subject)) return { kind: 'claude' }
  if (/(코덱스|codex)/i.test(subject)) return { kind: 'codex' }
  if (TASK.test(subject)) return { kind: 'windowClosed', reason: 'task' }
  return null
}
