import type { Intent } from '../commands/types'
import { splitSessionWakeWord } from '../commands/wakeWord'
import type { LearnedMatch } from '../learn/phrases'
import type { VoiceStat } from '../learn/voiceStats'
import type { Orchestrator } from '../orchestrator'
import { earlyIntent, sameIntent } from './earlyRun'
import type { Heard } from './heard'
import type { VoiceSession } from './session'
import { isCardAnswer, isStopOrDismiss, routeSession, type SessionRoute } from './sessionRoute'
import { SpeechTimer } from './speechTimer'
import { pickSessionAnswer } from './twoEars'
import type { VoiceEvent } from './voiceClient'

/** A card opened by a command said to Haru takes an answer without the wake word this long. */
export const CARD_ANSWER_MS = 6_000
/** Each kind of hint shows at most once in this time. */
export const HINT_GAP_MS = 60_000
/** Commands waiting behind the one under way; one more is refused. */
export const MAX_WAITING = 3
/** The line waits this long for one piece of work; it may hang (a PowerShell that never answers). */
export const MAX_WORK_MS = 120_000

const BUSY = '앞의 일을 하고 있어요'
const SAY_AGAIN = '다시 말해 주세요'
const CARD_CANCELLED = '앞의 확인은 취소했어요'
const MIC_LOST = '마이크가 끊겨서 듣기를 멈췄어요. 다시 불러 주세요'
type Hint = Extract<SessionRoute, { kind: 'hint' }>['hint']
const HINTS: Record<Hint, string> = {
  needWake: "'하루야'를 붙여 말해 주세요",
  cardNeedsWake: "'하루야, 응'이라고 말해 주세요"
}

type Deps = {
  now: () => number
  session: VoiceSession
  orch: Pick<
    Orchestrator,
    | 'waitingCard'
    | 'runEarly'
    | 'dropEarly'
    | 'handleTranscript'
    | 'runQuiet'
    | 'cancelCard'
    | 'closePanel'
    | 'lastLogged'
    | 'lastEarly'
  >
  match: (t: string) => Intent | null
  learned: (t: string) => LearnedMatch | null
  /** begin() also asks for the front window; use(): that window is the one commands act on. */
  targets: { begin: () => number; use: (id: number) => void }
  heard: (h: Heard | null) => void
  state: (s: 'idle' | 'listening') => void
  /** Times, kinds and counts only. */
  stats: (s: Omit<VoiceStat, 'at'>) => void
  notify: (text: string) => void
  /** Kinds and reasons only, never what was said. */
  log: (line: string) => void
}

/** One utterance. Work it starts keeps this object: seq numbers start over with each session. */
type Utterance = {
  startedAt: number
  /** The card waiting when it began: the only one it can be meant to answer. */
  cardAtStart: object | null
  /** The window in front when it began. */
  target: number
  /** The latest live text; speechEnd gives the final one. */
  partial: string | null
  timer: SpeechTimer
  /** orch.lastLogged when its first work began: another one afterwards is its own. */
  loggedBefore?: Orchestrator['lastLogged']
}

type Transcript = Extract<VoiceEvent, { type: 'transcript' }>
type Extra = Pick<VoiceStat, 'empty' | 'ear' | 'early'>

/** Something for the orchestrator to do. `sentence`: what the heard line shows for it. */
type Work = { u: Utterance } & (
  | { kind: 'early'; intent: Intent; text: string }
  | { kind: 'command' | 'answer'; text: string; sentence: string; extra: Extra }
  | { kind: 'quiet'; route: Extract<SessionRoute, { kind: 'quiet' }>; sentence: string; extra: Extra }
)

/** The line's wait for one piece of work: let go once, when it ends or after MAX_WORK_MS. */
type Hold = { held: boolean; release: () => void }

/** An error's message may hold what was said; its class does not. */
const errorName = (err: unknown): string => (err instanceof Error ? err.constructor.name : typeof err)

/**
 * Runs what is heard while Haru stays beside the user (stage 3.6 ①-2). Each utterance (seq) has
 * its own times, window and live text. routeSession decides what a sentence is; commands then run
 * one at a time in spoken order, while card answers and stop words act at once. Speech passed over
 * leaves no text anywhere: a reason in the log and a number in the stats.
 *
 * Whoever sends Haru back other than by voice, or sees the voice process die, calls clear().
 */
export class SessionRunner {
  /** Utterances begun whose transcript has not come, by seq. */
  private readonly open = new Map<number, Utterance>()
  /** Commands waiting their turn. */
  private readonly line: Work[] = []
  /** Work under way, last started last. More than one only for an answer, or an early run's own sentence. */
  private readonly running: Work[] = []
  /** Commands under way that came in another way (the first "하루야 …"): see during(). */
  private outside = 0
  /**
   * The utterance whose command ran early and was not settled yet. `ran`: it finished and was no
   * miss, or was not over in time (it may still do it).
   */
  private early: { u: Utterance; intent: Intent; ran: boolean } | null = null
  /** The last card a command said to Haru opened, and since when it can be answered. */
  private card: { card: object; at: number } | null = null
  /** The utterance whose live text is on the heard line. */
  private live: Utterance | null = null
  private readonly hintedAt = new Map<Hint, number>()
  private ignored = 0
  private listening = false

  constructor(private readonly deps: Deps) {}

  /** Session events only (isSessionEvent). Lines that come in after Haru was sent back do nothing. */
  onEvent(e: VoiceEvent): void {
    if (!this.deps.session.beside) return
    try {
      this.handle(e)
    } catch (err) {
      this.deps.log(`session ${e.type} failed: ${errorName(err)}`)
    }
  }

  /** After work outside the session (the first "하루야 …"): whether the card it left can be answered by voice. */
  cardOpened(byVoice: boolean): void {
    const card = this.deps.orch.waitingCard
    this.card = byVoice && card !== null ? { card, at: this.deps.now() } : null
  }

  /**
   * A command is at work that did not come in here (the first "하루야 …", a dictation): the line
   * waits until it is over, however it ends, but at most MAX_WORK_MS. Its caller reports a
   * failure, not this. `after` is called when the work ends, before the line goes on; `inTime`
   * false: the line did not wait that long, so a card on screen may belong to another command.
   */
  during(work: Promise<unknown>, after?: (inTime: boolean) => void): void {
    this.outside += 1
    const hold = this.hold('outside work', () => void (this.outside -= 1))
    const over = (): void => {
      try {
        after?.(hold.held)
      } catch (err) {
        this.deps.log(`session outside work: ${errorName(err)}`)
      } finally {
        hold.release()
      }
    }
    void work.then(over, over)
  }

  /** Makes the line wait until release() or the time limit, whichever comes first; `letGo` runs once. */
  private hold(kind: string, letGo: () => void): Hold {
    const hold: Hold = {
      held: true,
      release: () => {
        if (!hold.held) return
        hold.held = false
        clearTimeout(limit)
        letGo()
        this.next()
      }
    }
    const limit = setTimeout(() => {
      this.deps.log(`session ${kind} not over in time: the line goes on`)
      hold.release()
    }, MAX_WORK_MS)
    return hold
  }

  /**
   * Something is about to be shown. It counts for the work started last, but not for a quiet
   * command: runQuiet tells when its own result shows, and anything else may be a notice.
   */
  reacted(): void {
    const w = this.running.at(-1)
    if (w && w.kind !== 'quiet') w.u.timer.reacted()
  }

  /**
   * Haru was sent back, or the voice process died: open utterances are forgotten and the number of
   * passed-over ones is written. Commands already accepted still run.
   */
  clear(): void {
    this.forgetOpen()
    if (this.ignored === 0) return
    this.deps.stats({ source: 'session', ignored: this.ignored })
    this.ignored = 0
  }

  private handle(e: VoiceEvent): void {
    if (e.type === 'sessionStatus') return this.onStatus(e.on, e.reason)
    if (e.type === 'speechStart') {
      this.open.set(e.seq, {
        startedAt: this.deps.now(),
        cardAtStart: this.deps.orch.waitingCard,
        target: this.deps.targets.begin(),
        partial: null,
        timer: new SpeechTimer(this.deps.now)
      })
      return this.updateState()
    }
    if (e.type !== 'partial' && e.type !== 'speechEnd' && e.type !== 'transcript') return
    const u = e.seq === undefined ? undefined : this.open.get(e.seq)
    if (!u) return
    if (e.type === 'partial') {
      u.partial = e.text
      if (splitSessionWakeWord(e.text).heard || this.deps.session.isFresh(u.startedAt)) {
        this.live = u
        this.deps.heard({ text: e.text, final: false })
      }
    } else if (e.type === 'speechEnd') {
      u.partial = e.partial
      u.timer.ended()
      this.tryEarly(u, e.partial)
    } else {
      this.open.delete(e.seq!)
      u.timer.heard()
      this.updateState()
      this.onTranscript(u, e)
    }
  }

  private onStatus(on: boolean, reason?: string): void {
    if (on) return
    // The answer to our own off: what is open belongs to the session before this one
    if (reason === undefined) return this.forgetOpen()
    this.deps.log(`session ended: ${reason}`)
    this.deps.session.dismiss('voice')
    this.clear()
    this.deps.notify(MIC_LOST)
  }

  /** A safe command in the final live text runs before Whisper is done: only said to Haru, and only when nothing comes before it. */
  private tryEarly(u: Utterance, partial: string): void {
    const { orch, match, log } = this.deps
    if (this.open.size > 1 || this.outside > 0 || this.running.length > 0 || this.line.length > 0) return
    const { heard, rest } = splitSessionWakeWord(partial)
    if (!heard || orch.waitingCard !== null) return
    const intent = earlyIntent(partial, 'wake', match)
    if (!intent) return
    log(`session early run: ${intent.kind}`)
    this.early = { u, intent, ran: false }
    void this.run({ kind: 'early', u, intent, text: rest.trim() })
  }

  private onTranscript(u: Utterance, e: Transcript): void {
    const { session, match, learned } = this.deps
    // Cut off or thrown away unread: what sherpa heard of it answers nothing either
    if (e.empty === 'dropped') return this.passOver(u, 'dropped')
    const fresh = session.isFresh(u.startedAt)
    const card = this.cardFor(u)
    const extra: Extra = e.empty ? { empty: e.empty } : {}
    let text = e.text
    // A stop word stands, whatever sherpa heard: it must never turn into a yes
    if (card === 'answerable' && !isStopOrDismiss(text)) {
      const pick = pickSessionAnswer(text, u.partial, match)
      if (pick && 'conflict' in pick) {
        if (fresh) session.useFresh()
        return this.askAgain(u, extra)
      }
      if (pick?.from === 'sherpa') {
        text = pick.text
        extra.ear = 'sherpa'
      }
    }
    const route = routeSession(text, { fresh, card, match, learned })
    if (fresh && usesFresh(route)) session.useFresh()
    this.act(u, route, text, extra)
  }

  private act(u: Utterance, route: SessionRoute, sentence: string, extra: Extra): void {
    const { session, orch, log } = this.deps
    if (route.kind === 'command') {
      if (this.enqueue({ kind: 'command', u, text: route.text, sentence, extra })) return
      this.dropEarly(u)
      this.hideLive(u)
      log('session command refused: line full')
      return this.note(BUSY)
    }
    if (route.kind === 'quiet') {
      this.hideLive(u)
      // what ran early is compared when its turn comes: it may still be at work, and miss
      if (!this.enqueue({ kind: 'quiet', u, route, sentence, extra })) this.passOver(u, 'line full')
      return
    }
    this.dropEarly(u)
    if (route.kind === 'answer') {
      void this.run({ kind: 'answer', u, text: route.text, sentence, extra })
      return
    }
    if (route.kind === 'ignore') return this.passOver(u, route.reason)
    if (route.kind === 'hint') {
      this.passOver(u, route.hint)
      return this.hint(route.hint)
    }
    this.hideLive(u)
    log(`session ${route.kind}`)
    switch (route.kind) {
      case 'cancel':
        orch.cancelCard().catch((err) => log(`session cancel failed: ${errorName(err)}`))
        return
      case 'close':
        return orch.closePanel()
      case 'called':
        // from the end of that "하루야": words may have begun while it was being read
        return session.called(u.timer.startedAt ?? this.deps.now())
      case 'dismiss':
        session.dismiss('said')
        return this.clear()
    }
  }

  /** The waiting card as this utterance may answer it: judged by when its words began. */
  private cardFor(u: Utterance): 'answerable' | 'waiting' | null {
    const card = this.deps.orch.waitingCard
    if (card === null) return null
    if (this.card?.card !== card) return 'waiting'
    const after = u.startedAt - this.card.at
    return after >= 0 && after <= CARD_ANSWER_MS ? 'answerable' : 'waiting'
  }

  /** Whisper and sherpa heard different answers: the card stays, with a new 6 seconds. */
  private askAgain(u: Utterance, extra: Extra): void {
    this.cardOpened(true)
    this.dropEarly(u)
    this.hideLive(u)
    this.deps.log('session answer: two ears disagree')
    this.note(SAY_AGAIN)
    this.record(u, { ...extra, ear: 'conflict' })
  }

  /** False when too many commands wait already. */
  private enqueue(w: Work): boolean {
    if (this.line.length >= MAX_WAITING) return false
    this.line.push(w)
    this.next()
    return true
  }

  /**
   * Starts the next command when nothing is under way. An early run of that same sentence does not
   * count for handleTranscript, which waits for it and compares; a quiet run waits here.
   */
  private next(): void {
    const w = this.line[0]
    if (!w || this.outside > 0 || this.running.some((r) => r.u !== w.u || w.kind === 'quiet')) return
    this.line.shift()
    void this.run(w)
  }

  /** `w` is over, or took too long: nothing after this counts as its own. */
  private letGo(w: Work, finished: boolean): void {
    this.running.splice(this.running.indexOf(w), 1)
    if (finished || this.early?.u !== w.u) return
    // An early run that hangs may still do it: its own sentence must not do it a second time
    if (w.kind === 'early') this.early.ran = true
    else this.dropEarly(w.u)
  }

  /** A failure, of the work or of writing it down, must not stop the line; nor may one that hangs. */
  private async run(w: Work): Promise<void> {
    const { orch, log } = this.deps
    let finished = false
    this.running.push(w)
    const hold = this.hold(w.kind, () => this.letGo(w, finished))
    if (w.u.loggedBefore === undefined) w.u.loggedBefore = orch.lastLogged
    const cardBefore = orch.waitingCard
    try {
      if (w.kind === 'command' && this.answersUnseenCard(w.u, w.text)) return this.sayAgain(w.u)
      let done = w.kind !== 'quiet'
      try {
        done = await this.perform(w)
      } catch (err) {
        log(`session ${w.kind} failed: ${errorName(err)}`)
      }
      // Let go already: the card, the times and the heard line may belong to a later command
      if (!hold.held || w.kind === 'early') return
      if (w.kind === 'quiet') {
        // a card that came up meanwhile is not ours to answer by voice: this.card stays as it was
        if (done) this.record(w.u, w.extra)
        else this.passOver(w.u, 'miss')
        return
      }
      const cardAfter = orch.waitingCard
      if (cardAfter !== cardBefore) this.cardOpened(true)
      // Said before the card ahead of it came up: the user may not have seen what went away
      if (w.kind === 'command' && cardBefore !== null && cardBefore !== cardAfter && cardBefore !== w.u.cardAtStart)
        this.note(CARD_CANCELLED)
      this.record(w.u, w.extra)
    } catch (err) {
      log(`session ${w.kind} not recorded: ${errorName(err)}`)
    } finally {
      finished = true
      hold.release()
    }
  }

  /** "하루야, 응" that waited in line while a card came up: it was said before anyone saw that card. */
  private answersUnseenCard(u: Utterance, text: string): boolean {
    const card = this.deps.orch.waitingCard
    return card !== null && card !== u.cardAtStart && isCardAnswer(text, this.deps.match)
  }

  /** The card stays as it is: it came up only just now. */
  private sayAgain(u: Utterance): void {
    this.dropEarly(u)
    this.hideLive(u)
    this.deps.log('session answer: said before its card')
    this.note(SAY_AGAIN)
  }

  /** False when nothing was done (a quiet miss). Calls the orchestrator before the first await. */
  private async perform(w: Work): Promise<boolean> {
    const { orch, targets, log } = this.deps
    switch (w.kind) {
      case 'early':
        targets.use(w.u.target)
        if ((await orch.runEarly(w.intent, 'wake', w.text)) === 'done' && this.early?.u === w.u)
          this.early.ran = true
        return true
      case 'quiet': {
        // Whisper lost the "하루야" sherpa heard: what ran early is not run a second time
        const early = this.early?.u === w.u ? this.early : null
        this.dropEarly(w.u)
        if (early?.ran && sameIntent(early.intent, w.route.intent)) {
          w.extra.early = 'same'
          return true
        }
        // A card came up while it waited: it would miss, and must not take that card's window
        if (orch.waitingCard !== null) return false
        log(`session quiet: ${w.route.intent.kind}`)
        targets.use(w.u.target)
        const onShow = (): void => {
          w.u.timer.reacted()
          this.showFinal(w.sentence)
        }
        return (await orch.runQuiet(w.route.intent, w.route.text, w.route.learned, onShow)) === 'done'
      }
      case 'command':
      case 'answer':
        log(`session ${w.kind}`)
        // handleTranscript compares with whatever ran early: only its own sentence may
        if (this.early && this.early.u !== w.u) this.dropEarly(this.early.u)
        this.showFinal(w.sentence)
        if (w.kind === 'answer') {
          // no use(): the card keeps the window of the command that opened it
          await orch.handleTranscript(w.text, { ai: false, source: 'followup' })
        } else {
          targets.use(w.u.target)
          await orch.handleTranscript(w.text, { ai: true, source: 'wake' })
        }
        return true
    }
  }

  /** The stats line of a handled command or answer. */
  private record(u: Utterance, extra: Extra): void {
    const { orch, stats } = this.deps
    const times = u.timer.done()
    const logged = orch.lastLogged
    let early: Orchestrator['lastEarly'] = null
    if (this.early?.u === u) {
      this.early = null
      early = orch.lastEarly
    }
    stats({
      source: 'session',
      // by identity, not time: the command before may have logged in this same millisecond
      ...(logged && u.loggedBefore !== undefined && logged !== u.loggedBefore ? { by: logged.by } : {}),
      ...times,
      ...(early ? { early } : {}),
      ...extra
    })
  }

  /** Speech that nothing was done with: only counted. */
  private passOver(u: Utterance, reason: string): void {
    this.ignored += 1
    this.dropEarly(u)
    this.hideLive(u)
    this.deps.log(`session ignored: ${reason}`)
  }

  /** What ran early on this utterance stands, but no later sentence is compared with it. */
  private dropEarly(u: Utterance): void {
    if (this.early?.u !== u) return
    this.early = null
    const { orch, log } = this.deps
    if (orch.dropEarly()) log('session early run kept, sentence dropped')
    void orch.lastEarly // reading clears it: the next stats line is not about this one
  }

  private forgetOpen(): void {
    const forgotten = [...this.open.values()]
    this.open.clear()
    for (const u of forgotten) {
      this.dropEarly(u)
      this.hideLive(u)
    }
    this.updateState()
  }

  private updateState(): void {
    const on = this.open.size > 0
    if (on === this.listening) return
    this.listening = on
    this.deps.state(on ? 'listening' : 'idle')
  }

  private hint(kind: Hint): void {
    const now = this.deps.now()
    const last = this.hintedAt.get(kind)
    if (last !== undefined && now - last < HINT_GAP_MS) return
    this.hintedAt.set(kind, now)
    this.note(HINTS[kind])
  }

  private note(text: string): void {
    this.deps.heard({ text, final: true, note: true })
  }

  private showFinal(text: string): void {
    this.live = null
    this.deps.heard({ text, final: true })
  }

  /** Takes this utterance's live text off the heard line, if it is still there. */
  private hideLive(u: Utterance): void {
    if (this.live !== u) return
    this.live = null
    this.deps.heard(null)
  }
}

/** The first words came, unless it was only a hesitation; "하루야" alone opens its own window. */
function usesFresh(route: SessionRoute): boolean {
  if (route.kind === 'ignore') return route.reason !== 'empty' && route.reason !== 'filler'
  return route.kind !== 'called'
}
