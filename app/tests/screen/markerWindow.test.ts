import { expect, test, vi } from 'vitest'

vi.mock('electron', () => ({ BrowserWindow: class {} }))
const { markerHtml, RING_RADIUS } = await import('../../src/main/screen/markerWindow')

test('the label is escaped, never HTML', () => {
  const html = markerHtml(10, 20, '<b>저장</b>')
  expect(html).toContain('&lt;b&gt;저장&lt;/b&gt;')
  expect(html).not.toContain('<b>')
})

test('the ring is centered on the point', () => {
  const html = markerHtml(100, 200, '저장')
  expect(RING_RADIUS).toBe(22)
  expect(html).toContain(`left:${100 - RING_RADIUS}px`)
  expect(html).toContain(`top:${200 - RING_RADIUS}px`)
})

test('the page runs no script', () => {
  expect(markerHtml(1, 2, 'x')).not.toMatch(/<script/i)
})
