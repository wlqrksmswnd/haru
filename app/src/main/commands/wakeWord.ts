// Whisper spells the wake word in a few ways; extend the variants from real transcripts.
// After 야/아 must come the end or a space/punctuation, so "하루아침에" is not a wake word.
//
// The wake recording starts a little before "하루야", so the transcript may also begin with
//  - one short filler token before the wake word ("음, 하루야 …", "아 하루야 …"), or
//  - the cut form "루야" / "루 야" when slow speech pushed "하" out of the preroll
//    (only as the very first token, so "아 루야" or "그 루야는" stay ignored).
const SEP = '[\\s,.!?~…]'
const NAME = '(?:하루|아루|하로)\\s*[야아]'
const FILLER = '(?:어|음|아|자|저)'
const WAKE = new RegExp(
  `^${SEP}*(?:(?:${FILLER}${SEP}+)?${NAME}|루\\s*야)(?=$|${SEP})${SEP}*`
)

/** Strip a leading wake word from a transcript; `rest` is the text after it. */
export function splitWakeWord(text: string): { heard: boolean; rest: string } {
  const m = WAKE.exec(text)
  if (!m) return { heard: false, rest: text }
  return { heard: true, rest: text.slice(m[0].length) }
}
