import type { HaruState } from './orchestrator'

/**
 * The character's state, told by two sides: set() by the orchestrator and the one-shot recordings
 * (the last one counts), hear() by the session runner while an utterance beside the user is open
 * (stage 3.6 ①-2). Neither's idle wipes the other: working, then listening, then idle. Without a
 * session hear() is never called and every set() goes out as it is.
 */
export class CharacterState {
  private base: HaruState = 'idle'
  private hearing = false

  constructor(private readonly send: (s: HaruState) => void) {}

  set(s: HaruState): void {
    this.base = s
    this.send(this.shown())
  }

  hear(s: 'idle' | 'listening'): void {
    const before = this.shown()
    this.hearing = s === 'listening'
    if (this.shown() !== before) this.send(this.shown())
  }

  private shown(): HaruState {
    return this.hearing && this.base !== 'working' ? 'listening' : this.base
  }
}
