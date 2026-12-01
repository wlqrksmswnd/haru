import { expect, test } from 'vitest'
import { lineLevel, splitUrls } from '../src/renderer/logLine'

test('lineLevel marks errors and warnings only', () => {
  expect(lineLevel('Error: Cannot find module x')).toBe('err')
  expect(lineLevel('npm ERR! code ELIFECYCLE')).toBe('err')
  expect(lineLevel('Build failed in 1.2s')).toBe('err')
  expect(lineLevel('(!) warning: something')).toBe('warn')
  expect(lineLevel('WARN  deprecated package')).toBe('warn')
  expect(lineLevel('compiled with 0 errors')).toBeNull()
  expect(lineLevel('  ➜  Local:   http://localhost:5173/')).toBeNull()
})

test('splitUrls separates URLs from text', () => {
  expect(splitUrls('Local: http://localhost:5173/ ready')).toEqual([
    { text: 'Local: ', url: false },
    { text: 'http://localhost:5173/', url: true },
    { text: ' ready', url: false }
  ])
  expect(splitUrls('plain')).toEqual([{ text: 'plain', url: false }])
  expect(splitUrls('')).toEqual([])
})
