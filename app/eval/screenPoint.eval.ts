/**
 * `npm run eval:screen`: where-questions on fixed screen photos (eval/screen) with the real AI.
 * For each, whether pointAt lands in the expected box, and the time and cost. Never fails on a
 * miss (the answers vary); it prints the score. Needs ANTHROPIC_API_KEY (or another credential).
 */
import fs from 'node:fs'
import path from 'node:path'
import Anthropic from '@anthropic-ai/sdk'
import { test } from 'vitest'
import { createScreenAsk } from '../src/main/ai/screenAsk'

type Box = { x: number; y: number; width: number; height: number }
type ScreenCase = { file: string; question: string; where: boolean; mouse: { x: number; y: number }; box: Box; note?: string }

const dir = path.join(__dirname, 'screen')
const cases = JSON.parse(fs.readFileSync(path.join(dir, 'cases.json'), 'utf8')) as ScreenCase[]
const hasKey = !!process.env.ANTHROPIC_API_KEY || !!process.env.ANTHROPIC_AUTH_TOKEN

/** Width and height from a PNG's IHDR or a JPEG's SOF marker. */
function sizeOf(buf: Buffer): { width: number; height: number } {
  if (buf.readUInt32BE(0) === 0x89504e47) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
  let i = 2
  while (i < buf.length) {
    const marker = buf.readUInt16BE(i)
    const len = buf.readUInt16BE(i + 2)
    if (marker >= 0xffc0 && marker <= 0xffc3) return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) }
    i += 2 + len
  }
  throw new Error('unknown image size')
}

const inside = (p: { x: number; y: number }, b: Box): boolean =>
  p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height

test.skipIf(!hasKey)('screen pointing with the real AI', async () => {
  const ask = createScreenAsk(() => new Anthropic())
  let hits = 0
  let usd = 0
  const lines: string[] = []
  for (const c of cases) {
    const buf = fs.readFileSync(path.join(dir, c.file))
    const size = sizeOf(buf)
    const started = Date.now()
    const r = await ask({
      image: buf.toString('base64'),
      mediaType: c.file.endsWith('.png') ? 'image/png' : 'image/jpeg',
      ...size,
      question: c.question,
      mouse: c.mouse,
      where: c.where
    })
    const ms = Date.now() - started
    if (r.kind === 'error') {
      lines.push(`✗ ${c.file} "${c.question}": error ${r.reason} (${ms}ms)`)
      continue
    }
    usd += r.usage.usd
    const hit = r.point !== undefined && inside(r.point, c.box)
    if (hit) hits++
    const at = r.point ? `(${r.point.x}, ${r.point.y}) '${r.point.label}'` : '짚지 않음'
    lines.push(`${hit ? '✓' : '✗'} ${c.file} "${c.question}": ${at} ${ms}ms $${r.usage.usd.toFixed(4)} — ${r.text}`)
  }
  console.log(['', ...lines, `짚기 ${hits}/${cases.length}, 합계 $${usd.toFixed(4)}`, ''].join('\n'))
})
