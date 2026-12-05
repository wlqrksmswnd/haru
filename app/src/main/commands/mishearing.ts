// Words Whisper keeps writing wrong in Haru's commands, fixed only in a context where the
// right word is certain (voice accuracy design B3). Add entries from bench_asr results.
const FIXES: [RegExp, string][] = [
  // "포트 3000번" → "포토 3000번": only right before a number
  [/포토(?=\s*\d)/g, '포트'],
  // "삼천 번 포트" → "삼촌": only next to 포트 or before 번
  [/(?<=포트\s*)삼촌|삼촌(?=\s*(?:번|포트))/g, '삼천'],
  // Short answers, only as the whole sentence (bench set 2026-12-05, every setting)
  [/^최소$/, '취소'],
  [/^일본$/, '1번']
]

export function fixMishearing(text: string): string {
  return FIXES.reduce((t, [re, to]) => t.replace(re, to), text)
}
