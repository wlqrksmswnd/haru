// Words Whisper keeps writing wrong in Haru's commands, fixed only in a context where the
// right word is certain (voice accuracy design B3). Add entries from bench_asr results.
const FIXES: [RegExp, string][] = [
  // "포트 3000번" → "포토 3000번": only right before a number
  [/포토(?=\s*\d)/g, '포트'],
  // "삼천 번 포트" → "삼촌": only next to 포트 or before 번
  [/(?<=포트\s*)삼촌|삼촌(?=\s*(?:번|포트))/g, '삼천'],
  // Short answers, only as the whole sentence (bench set 2026-12-05, every setting)
  [/^최소$/, '취소'],
  [/^일본$/, '1번'],
  // Whisper writes the task words in English (bench 2026-12-06 ③): whole words right before a
  // task verb only, so "latest", "Build-Tools", "Build Tools 켜줘" and a project called "test"
  // stay as they are
  [/(?<![A-Za-z0-9_.-])build(?=\s*(?:해|돌려|실행|시작|로그|멈|중지|그만|꺼))/gi, '빌드'],
  [/(?<![A-Za-z0-9_.-])tests?(?=\s*(?:해|돌려|실행|시작|로그|멈|중지|그만|꺼))/gi, '테스트']
]

export function fixMishearing(text: string): string {
  return FIXES.reduce((t, [re, to]) => t.replace(re, to), text)
}
