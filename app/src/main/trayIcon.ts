/** --haru-accent #6EE7C8 (docs/design-colors.md), opaque, as the bytes of a BGRA bitmap. */
const MINT = [0xc8, 0xe7, 0x6e, 0xff] as const

/**
 * The tray icon while Haru stays beside the user and listens (stage 3.6 ①-2): a mint dot a third
 * of the icon wide in the lower right, seen also while the character is hidden. `bitmap` is
 * nativeImage.toBitmap() (BGRA) and is not changed. The dot fills its own corner: at 16 px a
 * round one would leave a hole there.
 */
export function withDot(bitmap: Buffer, width: number, height: number): Buffer {
  const out = Buffer.from(bitmap)
  const d = Math.max(1, Math.round(Math.min(width, height) / 3))
  const r = d / 2
  for (let dy = 0; dy < d; dy++) {
    for (let dx = 0; dx < d; dx++) {
      const x = dx + 0.5 - r
      const y = dy + 0.5 - r
      if (x * x + y * y > r * r && !(x > 0 && y > 0)) continue
      out.set(MINT, ((height - d + dy) * width + (width - d + dx)) * 4)
    }
  }
  return out
}
