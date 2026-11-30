type Rect = { x: number; y: number; width: number; height: number }

const WIDTH = 380
const HEIGHT = 440
const MARGIN = 12

/** Bottom-right corner of the work area (taskbar excluded), with a small margin. */
export function overlayBounds(workArea: Rect): { x: number; y: number; width: 380; height: 440 } {
  return {
    x: workArea.x + workArea.width - WIDTH - MARGIN,
    y: workArea.y + workArea.height - HEIGHT - MARGIN,
    width: WIDTH,
    height: HEIGHT
  }
}
