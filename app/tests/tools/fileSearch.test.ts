import { expect, test } from 'vitest'
import { searchSql, toFound } from '../../src/main/tools/fileSearch'

const scope = 'C:\\Users\\me'

test('searchSql: content and name, inside the user folder', () => {
  const sql = searchSql({ words: ['도쿄', '여행'], kind: 'any' }, scope)!
  expect(sql).toMatch(
    /^SELECT TOP 20 System\.ItemUrl, System\.ItemNameDisplay, System\.DateModified, System\.Kind FROM SYSTEMINDEX WHERE /
  )
  expect(sql).toContain("SCOPE='file:C:/Users/me'")
  expect(sql).toContain(`CONTAINS(*, '"도쿄*" AND "여행*"')`)
  expect(sql).toContain("System.FileName LIKE '%도쿄%'")
  expect(sql).toContain('ORDER BY System.Search.Rank DESC')
})

test('searchSql: special characters are dropped, nothing left is null', () => {
  expect(searchSql({ words: ["it's", 'a"b', '50%', 'x--;'], kind: 'any' }, scope)).toContain(
    `"its*" AND "ab*" AND "50*" AND "x*"`
  )
  expect(searchSql({ words: ["'", '%', '--'], kind: 'any' }, scope)).toBeNull()
})

test('searchSql: kinds, limits and a quoted scope', () => {
  expect(searchSql({ words: [], kind: 'picture' }, scope)).toContain("System.Kind = 'picture'")
  expect(searchSql({ words: [], kind: 'any' }, scope)).toBeNull()
  expect(searchSql({ words: ['보고서'], kind: 'folder' }, scope)).toContain("System.Kind = 'folder'")
  expect(searchSql({ words: Array(10).fill('가'), kind: 'any' }, scope)!.match(/"가\*"/g)).toHaveLength(6)
  expect(searchSql({ words: ['a'.repeat(50)], kind: 'any' }, scope)).toContain(`"${'a'.repeat(40)}*"`)
  expect(searchSql({ words: ['a'], kind: 'any' }, "C:\\Users\\o'neil")).toContain("SCOPE='file:C:/Users/o''neil'")
  expect(searchSql({ words: ['a'], kind: 'any' }, scope, 5)).toMatch(/^SELECT TOP 5 /)
})

test('toFound: folder, time, kind and duplicates', () => {
  const p = 'C:\\Users\\me\\Documents\\도쿄 여행.txt'
  const row = { path: p, name: '도쿄 여행.txt', modified: '2026-12-01T10:00:00Z', kind: 'document' }
  expect(toFound([row, row])).toEqual([
    {
      path: p,
      name: '도쿄 여행.txt',
      folder: 'C:\\Users\\me\\Documents',
      modified: Date.parse('2026-12-01T10:00:00Z'),
      isFolder: false
    }
  ])
  expect(toFound([{ path: 'C:\\Users\\me\\회의록', name: '회의록', modified: '', kind: 'folder' }])[0]).toMatchObject({
    isFolder: true,
    modified: 0
  })
})

// Review: this PC's index holds AppData items (Start Menu, caches); they hid the folder walk
test('searchSql leaves out AppData', () => {
  expect(searchSql({ words: ['discord'], kind: 'any' }, scope)).toContain("NOT SCOPE='file:C:/Users/me/AppData'")
})
