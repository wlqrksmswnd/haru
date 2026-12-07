import { desktopCapturer, nativeImage, screen, type BrowserWindow } from 'electron'
import { drawRing, fitSize, toImagePoint, toScreenPoint } from './shot'
import type { Marker } from './markerWindow'
import type { ScreenTools, Shot } from './types'

const JPEG_QUALITY = 80

/**
 * Screen questions (stage 3.5-6): the photo of the monitor the mouse is on, with Haru's own
 * windows left out (content protection on for the moment of the shot, then off again so the
 * user's own screenshots still show Haru). The photo stays in memory; nothing is written.
 */
export function createScreenTools(d: { ownWindows: () => BrowserWindow[]; marker: Marker }): ScreenTools {
  return {
    async capture(): Promise<Shot | null> {
      const cursor = screen.getCursorScreenPoint()
      const display = screen.getDisplayNearestPoint(cursor)
      const target = fitSize(display.size.width * display.scaleFactor, display.size.height * display.scaleFactor)
      const own = d.ownWindows().filter((w) => !w.isDestroyed())
      let sources: Electron.DesktopCapturerSource[] = []
      try {
        for (const w of own) w.setContentProtection(true)
        sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: target })
      } catch (e) {
        console.error('[haru] screen capture failed:', e)
        return null
      } finally {
        for (const w of own) if (!w.isDestroyed()) w.setContentProtection(false)
      }
      const source =
        sources.find((s) => s.display_id === String(display.id)) ?? (sources.length === 1 ? sources[0] : undefined)
      if (!source || source.thumbnail.isEmpty()) {
        console.error('[haru] screen capture: no picture for display', display.id, sources.length)
        return null
      }
      try {
        const size = source.thumbnail.getSize()
        const bitmap = source.thumbnail.toBitmap()
        const mouse = toImagePoint(cursor, display.bounds, size)
        drawRing(bitmap, size.width, size.height, mouse)
        const image = nativeImage.createFromBitmap(bitmap, size).toJPEG(JPEG_QUALITY).toString('base64')
        return { image, mediaType: 'image/jpeg', width: size.width, height: size.height, mouse, display: { ...display.bounds } }
      } catch (e) {
        console.error('[haru] screen photo failed:', e)
        return null
      }
    },
    point(shot, p) {
      const s = toScreenPoint(p, shot, shot.display)
      d.marker.show(shot.display, { x: s.x - shot.display.x, y: s.y - shot.display.y }, p.label)
    },
    clearPoint() {
      d.marker.hide()
    }
  }
}
