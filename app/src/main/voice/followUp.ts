/**
 * The short listen after a card that waits for an answer, so "응" / "2번" needs no wake word
 * (user decision 2026-12-05). Opened only after speech (not after a button click or an
 * unasked notice) and once per card.
 */
export class FollowUp {
  private lastCard: object | null = null

  /** `start` begins the follow-up recording; false when a recording is already under way. */
  constructor(private readonly start: () => boolean) {}

  /** Call after a spoken command was handled, with the card now waiting for an answer (or null). */
  afterSpeech(waiting: object | null): boolean {
    if (!waiting || waiting === this.lastCard) return false
    if (!this.start()) return false
    this.lastCard = waiting
    return true
  }

  /** Listen once more for the same card (the two recognizers heard different answers). */
  again(): boolean {
    return this.start()
  }
}
