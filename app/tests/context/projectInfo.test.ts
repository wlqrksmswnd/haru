import { afterEach, beforeEach, expect, test } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { isTextLine, readProjectSource } from '../../src/main/context/projectInfo'

let dir: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haru-info-'))
})
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

test('README: badges, HTML, blank lines and rules are skipped; headings lose #', () => {
  fs.writeFileSync(
    path.join(dir, 'README.md'),
    '<p align="center">\n[![ci](x)](y)\n![logo](l.png)\n\n# Path Mix\n===\n유튜브 플레이리스트를 섞어 주는 웹앱\n---\n셋\n넷\n다섯\n여섯\n'
  )
  expect(readProjectSource(dir).readme).toEqual([
    'Path Mix',
    '유튜브 플레이리스트를 섞어 주는 웹앱',
    '셋',
    '넷',
    '다섯'
  ])
})

test('isTextLine', () => {
  expect(isTextLine('')).toBe(false)
  expect(isTextLine('   ')).toBe(false)
  expect(isTextLine('[![build](a)](b)')).toBe(false)
  expect(isTextLine('<img src="x">')).toBe(false)
  expect(isTextLine('---')).toBe(false)
  expect(isTextLine('=====')).toBe(false)
  expect(isTextLine('# 제목')).toBe(true)
  expect(isTextLine('글')).toBe(true)
})

test('lowercase readme.md and a bare README are found', () => {
  fs.writeFileSync(path.join(dir, 'readme.md'), '작은 앱\n')
  expect(readProjectSource(dir).readme).toEqual(['작은 앱'])
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'haru-info-'))
  try {
    fs.writeFileSync(path.join(other, 'README'), '맨 README\n')
    expect(readProjectSource(other).readme).toEqual(['맨 README'])
  } finally {
    fs.rmSync(other, { recursive: true, force: true })
  }
})

test('package.json name and description; mtime is the newer file', () => {
  fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"path-mix","description":"섞기"}')
  fs.writeFileSync(path.join(dir, 'README.md'), '앱\n')
  fs.utimesSync(path.join(dir, 'package.json'), 1000, 1000)
  fs.utimesSync(path.join(dir, 'README.md'), 2000, 2000)
  const src = readProjectSource(dir)
  expect(src.name).toBe('path-mix')
  expect(src.description).toBe('섞기')
  expect(src.mtime).toBe(2_000_000)
})

test('broken package.json or a non-string description is ignored without throwing', () => {
  fs.writeFileSync(path.join(dir, 'package.json'), '{깨짐')
  const a = readProjectSource(dir)
  expect(a.name).toBeUndefined()
  expect(a.description).toBeUndefined()
  fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"x","description":3}')
  expect(readProjectSource(dir).description).toBeUndefined()
  fs.writeFileSync(path.join(dir, 'package.json'), '[1,2]')
  expect(readProjectSource(dir).name).toBeUndefined()
})

test('nothing there → empty source', () => {
  expect(readProjectSource(dir)).toEqual({ readme: [], mtime: 0 })
  expect(readProjectSource(path.join(dir, 'missing'))).toEqual({ readme: [], mtime: 0 })
})
