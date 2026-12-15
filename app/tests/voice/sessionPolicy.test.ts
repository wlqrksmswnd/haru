import { expect, test } from 'vitest'
import type { Intent } from '../../src/main/commands/types'
import { riskOf, SESSION_RISK, type SessionRisk } from '../../src/main/voice/sessionPolicy'

const kindsOf = (risk: SessionRisk): string[] =>
  (Object.keys(SESSION_RISK) as Intent['kind'][]).filter((k) => SESSION_RISK[k] === risk).sort()
const list = (s: string): string[] => s.trim().split(/\s+/).sort()

// An allow-list: a kind joins it only by a decision that a video may do it
test('only these kinds run without the wake word', () => {
  expect(kindsOf('now')).toEqual(
    list(`launchApp openSite volume arrangeWindows checkPort showLogs showTestLogs showClaude
      showSchedule showTimers showWatches showRoutines showTasks recentFiles docker`)
  )
})

test('the other kinds: judged, confirmed or an answer to a card', () => {
  expect(kindsOf('judge')).toEqual(
    list(`openProject openFolder findFiles startServer runTests runBuild showMail media calc clipboard ui
      setReminder laterCommand watch askScreen spotifyPlay spotifyNow spotifySet learningStats
      voiceStats aiBudget showRules showMacros agentStatus`)
  )
  expect(kindsOf('confirm')).toEqual(
    list(`killPort stopServer restartServer stopTests closeApp typeText dictate pressControl chatMessage
      addEvent moveEvent deleteEvent addTask cancelTimer stopWatch delegate agentCancel remember
      forgetRule defineMacro forgetMacro defineRoutine forgetRoutine markGame gameMode integrationCall`)
  )
  expect(kindsOf('answer')).toEqual(list('confirm choose misheard'))
})

test('docker start and stop are not immediate', () => {
  expect(riskOf({ kind: 'docker', op: 'list' })).toBe('now')
  expect(riskOf({ kind: 'docker', op: 'start', name: 'postgres' })).toBe('confirm')
  expect(riskOf({ kind: 'docker', op: 'stop', name: 'postgres' })).toBe('confirm')
})

test('every other kind is as the table says', () => {
  expect(riskOf({ kind: 'launchApp', app: '크롬' })).toBe('now')
  expect(riskOf({ kind: 'media', op: 'playPause' })).toBe('judge')
  expect(riskOf({ kind: 'killPort', port: 3000 })).toBe('confirm')
  expect(riskOf({ kind: 'confirm', yes: true })).toBe('answer')
})
