import { isSessionEvent, type VoiceEvent } from './voiceClient'

/** The "heard" line above the result (IPC `haru:heard`): live sherpa text, then Whisper's sentence. */
export type Heard = {
  text: string
  final: boolean
  /** A short notice from Haru herself (not something the user said): no "들은 말" prefix, goes after 4 seconds. */
  note?: true
}

/**
 * What to send on `haru:heard` for a voice event: a line, null to clear it, or undefined for nothing.
 * Live text is not sent while Haru is hidden (it would not show anyway, and must not reveal it).
 * Session events (sound from beside the user) never take this road; they have their own.
 */
export function heardFor(
  e: VoiceEvent,
  opts: { hidden: boolean; ignored: boolean }
): Heard | null | undefined {
  if (isSessionEvent(e)) return undefined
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
