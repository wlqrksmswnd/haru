// Whisper spells the wake word in a few ways; extend the variants from real transcripts.
// After 야/아 must come the end or a space/punctuation, so "하루아침에" is not a wake word.
const WAKE = /^[\s,.!?~]*(?:하루|아루|하로)\s*[야아](?=$|[\s,.!?~])[\s,.!?~]*/

/** Strip a leading wake word from a transcript; `rest` is the text after it. */
export function splitWakeWord(text: string): { heard: boolean; rest: string } {
  const m = WAKE.exec(text)
  if (!m) return { heard: false, rest: text }
  return { heard: true, rest: text.slice(m[0].length) }
}
