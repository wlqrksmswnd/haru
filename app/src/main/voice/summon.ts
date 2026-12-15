import type { DismissWhy } from './session'

// Decisions about calling Haru and sending her back (stage 3.6 ①-2) that index.ts acts on.

export const GOODBYE = '쉬고 있을게요. 부르면 올게요'
export const WAS_AWAY = '쉬고 있어요. 다시 불러 주세요'

/**
 * What the listen key does. `listen`: one recording, as without continuous listening.
 * `takeOver`: the follow-up recording under way would swallow the next words (the session starts
 * only after it), so it becomes this key's recording and Haru is called too.
 */
export type HotkeyPress = 'gameMode' | 'gaveUp' | 'notReady' | 'listen' | 'summon' | 'takeOver' | 'dismiss'

export function hotkeyPress(now: {
  gameMode: boolean
  gaveUp: boolean
  ready: boolean
  continuous: boolean
  beside: boolean
  followingUp: boolean
}): HotkeyPress {
  if (now.gameMode) return 'gameMode'
  if (now.gaveUp) return 'gaveUp'
  if (!now.ready) return 'notReady'
  if (!now.continuous) return 'listen'
  if (now.beside) return 'dismiss'
  return now.followingUp ? 'takeOver' : 'summon'
}

/** The bubble after Haru was sent back, or null: only the user's own doing, and never over a waiting card. */
export function goodbyeFor(why: DismissWhy | null, cardWaiting: boolean): string | null {
  return !cardWaiting && (why === 'said' || why === 'hotkey' || why === 'menu') ? GOODBYE : null
}

/**
 * The one-shot recording under way (wake word, F8, follow-up, dictation), and whether Haru was
 * sent back during it: what it heard must not call her again (oneShotPlan).
 */
export class OneShotRecording {
  private underWay = false
  private back = false

  get sentBack(): boolean {
    return this.back
  }

  /** Asked for or begun. Told more than once for one recording ("wake", then "listening"). */
  started(): void {
    this.underWay = true
  }

  /** Haru was sent back, for whatever reason. */
  dismissed(): void {
    if (this.underWay) this.back = true
  }

  /** It was read, failed, or its process is gone. True when Haru was sent back during it. */
  over(): boolean {
    const was = this.back
    this.underWay = false
    this.back = false
    return was
  }
}

/**
 * The PC locked or asleep: Haru was sent back and says so once when the user is back, however
 * many of the four events came. A wake-up behind the lock screen is not being back yet.
 */
export class Away {
  private locked = false
  private asleep = false
  private owed = false

  get away(): boolean {
    return this.locked || this.asleep
  }

  /** `wasBeside`: Haru was sent back by this. */
  left(how: 'lock' | 'sleep', wasBeside: boolean): void {
    if (how === 'lock') this.locked = true
    else this.asleep = true
    if (wasBeside) this.owed = true
  }

  /** True when the notice is due now. */
  back(how: 'lock' | 'sleep'): boolean {
    this.asleep = false // an unlocked PC is awake too
    if (how === 'lock') this.locked = false
    if (this.away || !this.owed) return false
    this.owed = false
    return true
  }
}
