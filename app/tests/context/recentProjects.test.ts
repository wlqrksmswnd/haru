import { expect, test } from 'vitest'
import {
  RECENT_WINDOW_MS,
  RecentProjects,
  SAMPLE_MS
} from '../../src/main/context/recentProjects'
import type { ForegroundInfo } from '../../src/main/context/projects'

const code = (proj: string): ForegroundInfo => ({
  title: `a.ts - ${proj} - Visual Studio Code`,
  processName: 'Code'
})
const chrome: ForegroundInfo = { title: 'Docs - Chrome', processName: 'chrome' }

function sampleMany(r: RecentProjects, fg: ForegroundInfo, from: number, count: number): number {
  let t = from
  for (let i = 0; i < count; i++) {
    r.sample(fg, t)
    t += SAMPLE_MS
  }
  return t
}

test('sums time per project in the last 10 minutes', () => {
  const r = new RecentProjects()
  let t = sampleMany(r, code('A'), 0, 6) // A 30s
  t = sampleMany(r, code('B'), t, 4) // B 20s
  t = sampleMany(r, code('A'), t, 2) // A +10s = 40s
  t = sampleMany(r, chrome, t, 10)
  expect(r.mostViewed(t)).toBe('A')
})

test('old samples drop out', () => {
  const r = new RecentProjects()
  let t = sampleMany(r, code('A'), 0, 50) // long ago
  t = sampleMany(r, code('B'), t + RECENT_WINDOW_MS, 2)
  expect(r.mostViewed(t)).toBe('B')
  expect(r.mostViewed(t + RECENT_WINDOW_MS + SAMPLE_MS)).toBeNull()
})

test('non VS Code windows are ignored', () => {
  const r = new RecentProjects()
  sampleMany(r, chrome, 0, 5)
  r.sample(null, 30_000)
  expect(r.mostViewed(30_000)).toBeNull()
})

test('null when nothing viewed', () => {
  expect(new RecentProjects().mostViewed(1000)).toBeNull()
})
