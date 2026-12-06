/**
 * Macro definitions (Task F): "'집중 모드'라고 하면 크롬 켜고 bookdam 서버 켜줘",
 * "회의 모드는 클로드 보여주고 서버 꺼줘". Only splits the sentence; the steps are read by the
 * rules (or the AI) in the Orchestrator. No imports, so the matcher can use it.
 */
const DEFINE_SAY = /^['"‘“]?(.+?)['"’”]?\s*(?:이?라고|하고)\s*(?:말\s*)?하면\s+(.+)$/
const DEFINE_MODE = /^(.+?\s*모드)(?:는|은)\s+(.+)$/
/** Between steps: a comma, 그리고, (그) 다음에. */
const BETWEEN = /\s*(?:,|，|그리고|그\s*다음에?|다음에)\s*/
/**
 * "…고" joining two commands, by the verb stems Haru's commands use, and what the stem becomes
 * on its own ("켜고" → "켜", "돌리고" → "돌려", "빌드하고" → "빌드해").
 */
const JOIN = /(보여주|켜주|꺼주|열어주|돌려주|띄워주|켜|열|끄|돌리|띄우|틀|하)고(?:\s+|$)/g
const STEM: Record<string, string> = {
  켜주: '켜줘',
  꺼주: '꺼줘',
  열어주: '열어줘',
  돌려주: '돌려줘',
  띄워주: '띄워줘',
  켜: '켜',
  열: '열어',
  끄: '꺼',
  돌리: '돌려',
  띄우: '띄워',
  보여주: '보여줘',
  틀: '틀어',
  하: '해'
}

/** The steps of a macro body, each a sentence the matcher can read. */
export function splitSteps(body: string): string[] {
  const out: string[] = []
  for (const chunk of body.split(BETWEEN)) {
    let last = 0
    for (const m of chunk.matchAll(JOIN)) {
      const raw = chunk.slice(last, m.index)
      // "크롬 켜고": "크롬 켜"; "빌드하고": "빌드해", "이상한 거 하고": "이상한 거 해"
      out.push(m[1] === '하' ? `${raw}해`.trim() : `${raw.trim()} ${STEM[m[1]]}`.trim())
      last = (m.index ?? 0) + m[0].length
    }
    const rest = chunk.slice(last).trim()
    if (rest) out.push(rest)
  }
  return out.filter((s) => s.trim() !== '')
}

/** The macro's name and step sentences, or null when this is no macro definition. */
export function parseMacroDefinition(t: string): { name: string; steps: string[] } | null {
  const m = t.match(DEFINE_SAY) ?? t.match(DEFINE_MODE)
  if (!m) return null
  const name = m[1].trim()
  const steps = splitSteps(m[2])
  return name !== '' && steps.length >= 2 ? { name, steps } : null
}
