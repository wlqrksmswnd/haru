/**
 * Game mode on/off from what the 5-second sampling sees and what the user chose in the menu
 * (settings design 5.4):
 * - a game seen in front turns it on; it stays on while that process lives (Alt+Tab keeps it);
 * - turned on by hand it stays on until turned off by hand;
 * - turned off by hand during a game, that process does not turn it on again;
 * - nothing set by hand survives a restart (a new object starts with detection only).
 */
export type GameSeen = { pid: number; exe: string }
export type Change = 'on' | 'off' | null

export class GameMode {
  private byHand = false
  private game: GameSeen | null = null
  private suppressed: number | null = null

  get on(): boolean {
    return this.byHand || this.game !== null
  }

  /** The game that turned it on automatically, if any. */
  get current(): GameSeen | null {
    return this.game
  }

  sample(seen: GameSeen | null, alive: (pid: number) => boolean): Change {
    const before = this.on
    if (this.game && !alive(this.game.pid)) this.game = null
    if (this.suppressed !== null && !alive(this.suppressed)) this.suppressed = null
    if (seen && !this.game && seen.pid !== this.suppressed) this.game = seen
    return this.change(before)
  }

  manual(on: boolean): Change {
    const before = this.on
    if (on) {
      this.byHand = true
    } else {
      this.byHand = false
      if (this.game) this.suppressed = this.game.pid
      this.game = null
    }
    return this.change(before)
  }

  private change(before: boolean): Change {
    return before === this.on ? null : this.on ? 'on' : 'off'
  }
}
