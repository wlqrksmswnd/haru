import { afterEach, beforeEach, expect, test } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  listProjects,
  normalizeAlias,
  normalizeName,
  projectFromVSCodeTitle,
  resolveProject,
  type ForegroundInfo
} from '../../src/main/context/projects'

test('projectFromVSCodeTitle', () => {
  expect(projectFromVSCodeTitle('index.ts - Path Mix - Visual Studio Code')).toBe('Path Mix')
  expect(projectFromVSCodeTitle('● index.ts - bookdam - Visual Studio Code')).toBe('bookdam')
  expect(projectFromVSCodeTitle('Path Mix - Visual Studio Code')).toBe('Path Mix')
  expect(projectFromVSCodeTitle('YouTube - Chrome')).toBeNull()
})

test('normalizeName', () => {
  expect(normalizeName('Path Mix')).toBe('pathmix')
  expect(normalizeName('my-App_2')).toBe('myapp2')
})

const P = [
  { name: 'Path Mix', path: 'C:/d/Path Mix' },
  { name: 'bookdam', path: 'C:/d/bookdam' }
]
const vscodeFg = (proj: string): ForegroundInfo => ({
  title: `a.ts - ${proj} - Visual Studio Code`,
  processName: 'Code'
})
const chromeFg: ForegroundInfo = { title: 'YouTube - Chrome', processName: 'chrome' }

test('spoken name wins', () =>
  expect(resolveProject('pathmix', vscodeFg('bookdam'), null, P)).toEqual({ project: P[0] }))
test('foreground VS Code used when no name', () =>
  expect(resolveProject(undefined, vscodeFg('bookdam'), 'C:/d/Path Mix', P)).toEqual({
    project: P[1]
  }))
test('falls back to lastProject when VS Code not in front', () =>
  expect(resolveProject(undefined, chromeFg, 'C:/d/Path Mix', P)).toEqual({ project: P[0] }))
test('lastProject matches despite slash/case differences', () =>
  expect(resolveProject(undefined, null, 'c:\\D\\path mix', P)).toEqual({ project: P[0] }))
test('nothing known gives error', () =>
  expect(resolveProject(undefined, chromeFg, null, P)).toEqual({
    error: '어느 프로젝트인지 모르겠어요. 프로젝트 이름을 말해 주세요'
  }))
test('VS Code title with unknown project falls through to lastProject', () =>
  expect(resolveProject(undefined, vscodeFg('other'), 'C:/d/bookdam', P)).toEqual({
    project: P[1]
  }))
test('unknown spoken name gives error', () =>
  expect(resolveProject('zzz', null, null, P)).toEqual({
    error: "'zzz' 프로젝트를 못 찾았어요",
    miss: true
  }))
test('exact match preferred over containment', () => {
  const ps = [
    { name: 'app-web', path: 'C:/d/app-web' },
    { name: 'app', path: 'C:/d/app' }
  ]
  expect(resolveProject('app', null, null, ps)).toEqual({ project: ps[1] })
  expect(resolveProject('web', null, null, ps)).toEqual({ project: ps[0] })
})

test('recent wins over lastProject', () =>
  expect(resolveProject(undefined, chromeFg, 'C:/d/Path Mix', P, {}, 'bookdam')).toEqual({
    project: P[1]
  }))
test('front VS Code wins over recent', () =>
  expect(resolveProject(undefined, vscodeFg('Path Mix'), null, P, {}, 'bookdam')).toEqual({
    project: P[0]
  }))
test('unknown recent name falls through to lastProject', () =>
  expect(resolveProject(undefined, chromeFg, 'C:/d/Path Mix', P, {}, 'other')).toEqual({
    project: P[0]
  }))
test('recent name matches despite case and spaces', () =>
  expect(resolveProject(undefined, null, null, P, {}, 'pathmix')).toEqual({ project: P[0] }))

let dir: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haru-proj-'))
})
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

test('listProjects finds folders with package.json or .git only', () => {
  fs.mkdirSync(path.join(dir, 'withPkg'))
  fs.writeFileSync(path.join(dir, 'withPkg', 'package.json'), '{}')
  fs.mkdirSync(path.join(dir, 'withGit', '.git'), { recursive: true })
  fs.mkdirSync(path.join(dir, 'plain'))
  fs.writeFileSync(path.join(dir, 'file.txt'), 'x')
  const names = listProjects([dir, path.join(dir, 'missing')])
    .map((p) => p.name)
    .sort()
  expect(names).toEqual(['withGit', 'withPkg'])
  expect(listProjects([dir]).find((p) => p.name === 'withPkg')!.path).toBe(
    path.join(dir, 'withPkg')
  )
})

test('resolveProject uses project alias', () => {
  expect(resolveProject('플리 만들기', null, null, P, { 플리만들기: 'bookdam' })).toEqual({
    project: P[1]
  })
})

test('resolveProject alias to a vanished project falls back to the spoken name', () => {
  expect(resolveProject('path mix', null, null, P, { pathmix: 'gone' })).toEqual({ project: P[0] })
})

test('resolveProject spoken not found has miss', () => {
  expect(resolveProject('zzz', null, null, P, { aaa: 'bookdam' })).toMatchObject({ miss: true })
  expect(resolveProject(undefined, null, null, P)).not.toHaveProperty('miss')
})

test('normalizeAlias follows normalizeName', () => {
  expect(normalizeAlias('디 코')).toBe('디코')
  expect(normalizeAlias('My-App_2')).toBe('myapp2')
})
