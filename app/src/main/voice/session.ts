/** After "하루야" alone or F8, speech begun this soon is taken as said to Haru. */
export const FRESH_MS = 10_000

/** Why Haru went back to resting. "voice": the voice process gave up or the microphone is gone. */
export type DismissWhy = 'said' | 'hotkey' | 'menu' | 'game' | 'lock' | 'sleep' | 'quit' | 'voice'

/**
 * Whether Haru rests (waits for the wake word) or stays beside the user and keeps listening
 * (stage 3.6 ①-2). No timer: however long it is quiet, only dismiss() sends Haru back.
 */
export class VoiceSession {
  private on = false
  /** When the window for the first words begins; null when there is none. */
  private freshFrom: number | null = null

  constructor(
    private readonly deps: {
      now: () => number
      /** carry: keep the sound from just before, so words right after "하루야" are not cut. */
      setListening: (on: boolean, carry: boolean) => void
      /** Only on a real change; `why` is null when Haru was called. */
      changed: (beside: boolean, why: DismissWhy | null) => void
    }
  ) {}

  get beside(): boolean {
    return this.on
  }

  /** `bare`: called with no command after it (F8, "하루야" alone), so the next words are for Haru. */
  summon(by: 'wake' | 'hotkey', bare: boolean): void {
    if (bare) this.freshFrom = this.deps.now()
    if (this.on) return
    this.on = true
    this.deps.setListening(true, by === 'wake')
    this.deps.changed(true, null)
  }

  /** "하루야" alone, heard while beside the user. `since`: when that utterance ended (its speechEnd), not when it was read. */
  called(since: number = this.deps.now()): void {
    if (this.on) this.freshFrom = since
  }

  /** False, with nothing done, when Haru was resting already. */
  dismiss(why: DismissWhy): boolean {
    if (!this.on) return false
    this.on = false
    this.freshFrom = null
    this.deps.setListening(false, false)
    this.deps.changed(false, why)
    return true
  }

  /** Judged by when the words began: reading them may take longer than the window. */
  isFresh(startedAt: number): boolean {
    return this.freshFrom !== null && startedAt >= this.freshFrom && startedAt - this.freshFrom <= FRESH_MS
  }

  /** The first words came: the next ones need the wake word again. */
  useFresh(): void {
    this.freshFrom = null
  }
}
