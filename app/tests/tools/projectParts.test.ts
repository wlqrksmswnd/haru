import { afterEach, beforeEach, expect, test } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { findParts, isSkippedFolder, listSubfolders } from '../../src/main/tools/projectParts'

let root: string
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'haru-parts-'))
})
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

const project = () => ({ name: 'Haru', path: root })
function write(rel: string, text = ''): void {
  const f = path.join(root, rel)
  fs.mkdirSync(path.dirname(f), { recursive: true })
  fs.writeFileSync(f, text, 'utf8')
}
const pkg = (scripts: Record<string, string>) => JSON.stringify({ scripts })

test('root npm only', () => {
  write('package.json', pkg({ test: 'vitest', build: 'vite build' }))
  expect(findParts(project())).toEqual([
    { label: 'Haru', dir: root, npm: { scripts: { test: 'vitest', build: 'vite build' } } }
  ])
})

test('app and voice subfolders', () => {
  write('app/package.json', pkg({ test: 'vitest run' }))
  write('voice/pyproject.toml')
  write('voice/.venv/Scripts/python.exe')
  write('docs/readme.md')
  expect(findParts(project())).toEqual([
    { label: 'app', dir: path.join(root, 'app'), npm: { scripts: { test: 'vitest run' } } },
    {
      label: 'voice',
      dir: path.join(root, 'voice'),
      pytest: { python: path.join(root, 'voice', '.venv', 'Scripts', 'python.exe') }
    }
  ])
})

test('root comes first, then subfolders by name', () => {
  write('package.json', pkg({}))
  write('zeta/pytest.ini')
  write('alpha/package.json', pkg({}))
  expect(findParts(project()).map((p) => p.label)).toEqual(['Haru', 'alpha', 'zeta'])
})

test('skips node_modules and dot folders', () => {
  write('node_modules/x/package.json', pkg({}))
  write('node_modules/package.json', pkg({}))
  write('.git/package.json', pkg({}))
  write('.hidden/package.json', pkg({}))
  for (const d of ['dist', 'out', 'build', '.venv']) write(`${d}/package.json`, pkg({}))
  expect(findParts(project())).toEqual([])
  expect(isSkippedFolder('node_modules')).toBe(true)
  expect(isSkippedFolder('.github')).toBe(true)
  expect(isSkippedFolder('app')).toBe(false)
})

test('pytest without venv uses python', () => {
  write('tests/test_x.py')
  expect(findParts(project())).toEqual([{ label: 'Haru', dir: root, pytest: { python: 'python' } }])
})

test('a tests/ folder alone does not make an npm project a pytest part', () => {
  write('package.json', pkg({ build: 'x' }))
  write('tests/a.test.js')
  expect(findParts(project())).toEqual([
    { label: 'Haru', dir: root, npm: { scripts: { build: 'x' } } }
  ])
})

test('a folder can be both npm and pytest', () => {
  write('package.json', pkg({ build: 'x' }))
  write('pytest.ini')
  expect(findParts(project())).toEqual([
    { label: 'Haru', dir: root, npm: { scripts: { build: 'x' } }, pytest: { python: 'python' } }
  ])
})

test('folder with nothing is not a part; broken package.json is not npm', () => {
  write('empty/readme.md')
  write('broken/package.json', '{ nope')
  expect(findParts(project())).toEqual([])
})

test('missing project folder → no parts', () => {
  expect(findParts({ name: 'x', path: path.join(root, 'nope') })).toEqual([])
  expect(listSubfolders(path.join(root, 'nope'))).toEqual([])
})

test('listSubfolders: folders only, skipped ones out, by name', () => {
  write('b/x')
  write('a/x')
  write('file.txt')
  write('node_modules/x')
  expect(listSubfolders(root)).toEqual(['a', 'b'])
})
