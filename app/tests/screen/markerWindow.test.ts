import { expect, test, vi } from 'vitest'

type R = { x: number; y: number; width: number; height: number }
/** Like Electron on Windows: the first move onto a monitor with another scale comes out scaled. */
class FakeWindow {
  static last: FakeWindow
  bounds: R = { x: 0, y: 0, width: 800, height: 600 }
  moved = false
  constructor() {
    FakeWindow.last = this
  }
  setBounds(b: R): void {
    this.bounds = this.moved ? { ...b } : { ...b, width: Math.round(b.width * 0.8), height: Math.round(b.height * 0.8) }
    this.moved = true
  }
  getBounds(): R {
    return { ...this.bounds }
  }
  setAlwaysOnTop(): void {}
  setIgnoreMouseEvents(): void {}
  setContentProtection(): void {}
  isDestroyed(): boolean {
    return false
  }
  isVisible(): boolean {
    return false
  }
  hide(): void {}
  showInactive(): void {}
  loadURL(): Promise<void> {
    return new Promise(() => {})
  }
}
vi.mock('electron', () => ({ BrowserWindow: FakeWindow }))
const { markerHtml, RING_RADIUS, createMarker } = await import('../../src/main/screen/markerWindow')

// final review: a second monitor with another scale could leave the ring window the wrong size
test('the ring window ends up exactly on the monitor, even when the first move is off', () => {
  const target = { x: 1536, y: 0, width: 1920, height: 1080 }
  createMarker().show(target, { x: 10, y: 10 }, '저장')
  expect(FakeWindow.last.getBounds()).toEqual(target)
})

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
