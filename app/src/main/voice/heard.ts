import type { VoiceEvent } from './voiceClient'

/** The "heard" line above the result (IPC `haru:heard`): live sherpa text, then Whisper's sentence. */
export type Heard = { text: string; final: boolean }

/**
 * What to send on `haru:heard` for a voice event: a line, null to clear it, or undefined for nothing.
 * Live text is not sent while Haru is hidden (it would not show anyway, and must not reveal it).
 */
export function heardFor(
  e: VoiceEvent,
  opts: { hidden: boolean; ignored: boolean }
): Heard | null | undefined {
  switch (e.type) {
    case 'partial':
      return opts.hidden ? undefined : { text: e.text, final: false }
    case 'transcript':
      return opts.ignored || e.text.trim() === '' ? null : { text: e.text, final: true }
    case 'error':
    case 'crashed':
    case 'gaveUp':
      return null
    default:
      return undefined
  }
}
