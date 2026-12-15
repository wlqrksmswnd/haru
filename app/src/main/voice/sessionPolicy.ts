import type { Intent } from '../commands/types'

/**
 * What a command heard without the wake word may do while Haru stays beside the user (it may be
 * a video or someone else talking). now: runs at once. judge: easily undone, only once the
 * speech is judged to be for Haru. confirm: hard to undo, also needs a confirm card. answer: only
 * answers a waiting card. Until there is a judge (stage ②-2), judge and confirm both need "하루야".
 */
export type SessionRisk = 'now' | 'judge' | 'confirm' | 'answer'

/** An allow-list: a new command kind fails typecheck until it gets its line here. */
export const SESSION_RISK: Record<Intent['kind'], SessionRisk> = {
  launchApp: 'now',
  openSite: 'now',
  volume: 'now',
  arrangeWindows: 'now',
  checkPort: 'now',
  showLogs: 'now',
  showTestLogs: 'now',
  showClaude: 'now',
  showSchedule: 'now',
  showTimers: 'now',
  showWatches: 'now',
  showRoutines: 'now',
  showTasks: 'now',
  recentFiles: 'now',
  // the list only: riskOf says confirm for start and stop
  docker: 'now',

  openProject: 'judge',
  openFolder: 'judge',
  findFiles: 'judge',
  startServer: 'judge',
  runTests: 'judge',
  runBuild: 'judge',
  showMail: 'judge',
  media: 'judge',
  calc: 'judge',
  clipboard: 'judge',
  // a new chat empties the sheet, a copy replaces the clipboard
  ui: 'judge',
  setReminder: 'judge',
  laterCommand: 'judge',
  watch: 'judge',
  askScreen: 'judge',
  spotifyPlay: 'judge',
  spotifyNow: 'judge',
  spotifySet: 'judge',
  learningStats: 'judge',
  voiceStats: 'judge',
  aiBudget: 'judge',
  showRules: 'judge',
  showMacros: 'judge',
  agentStatus: 'judge',

  killPort: 'confirm',
  stopServer: 'confirm',
  restartServer: 'confirm',
  stopTests: 'confirm',
  closeApp: 'confirm',
  typeText: 'confirm',
  dictate: 'confirm',
  pressControl: 'confirm',
  chatMessage: 'confirm',
  addEvent: 'confirm',
  moveEvent: 'confirm',
  deleteEvent: 'confirm',
  addTask: 'confirm',
  cancelTimer: 'confirm',
  stopWatch: 'confirm',
  delegate: 'confirm',
  agentCancel: 'confirm',
  remember: 'confirm',
  forgetRule: 'confirm',
  defineMacro: 'confirm',
  forgetMacro: 'confirm',
  defineRoutine: 'confirm',
  forgetRoutine: 'confirm',
  markGame: 'confirm',
  gameMode: 'confirm',
  integrationCall: 'confirm',

  confirm: 'answer',
  choose: 'answer',
  misheard: 'answer'
}

/** The risk of this very command; the table alone does not tell docker's list from start and stop. */
export function riskOf(i: Intent): SessionRisk {
  if (i.kind === 'docker' && i.op !== 'list') return 'confirm'
  return SESSION_RISK[i.kind]
}
