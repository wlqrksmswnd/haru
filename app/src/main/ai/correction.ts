/** "아니, ○○" corrects only an AI app/project command made this recently. */
export const CORRECTION_TTL_MS = 30_000

// Longest first, and a separator is required: "아니야" alone is a plain "no" (matcher's NO).
const LEAD = /^(아니요|아니야|아니|아냐|아뇨)[\s,.!?]+(.+)$/
// Endings that are not part of the name: "크롬이라고", "디스코드 말이야", "디스코드요", "디스코드 켜줘".
const TAIL = /\s*(켜\s*줘|켜|열어\s*줘|열어|말이야|이라고요?|라고요?|이야|야|요)$/

/** The corrected name in "아니, 디스코드" / "아니 디코 말고 디스코드", or null if this is no correction. */
export function matchCorrection(text: string): { name: string } | null {
  const m = LEAD.exec(text.trim().replace(/[.!?]+$/, ''))
  if (!m) return null
  let rest = m[2].trim()
  const instead = /(?:^|\s)말고(?:\s+(.*))?$/.exec(rest)
  if (instead) rest = (instead[1] ?? '').trim()
  for (let i = 0; i < 3; i++) {
    const next = rest.replace(TAIL, '').trim()
    if (next === rest) break
    rest = next
  }
  rest = rest.replace(/[\s,.!?]+$/, '')
  return rest === '' ? null : { name: rest }
}
