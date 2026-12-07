import { expect, test } from 'vitest'
import { resolveFolders } from '../../src/main/agent/folders'
import type { KnownFolder } from '../../src/main/commands/fileParse'

const HOME = 'C:\\Users\\u'
const known = (f: KnownFolder): string =>
  ({
    downloads: `${HOME}\\Downloads`,
    desktop: `${HOME}\\Desktop`,
    documents: `${HOME}\\Documents`,
    pictures: `${HOME}\\Pictures`,
    music: `${HOME}\\Music`,
    videos: `${HOME}\\Videos`,
    home: HOME
  })[f]

const TREE: Record<string, string[]> = {
  [`${HOME}\\Desktop`]: [`${HOME}\\Desktop\\하루시험`, `${HOME}\\Desktop\\work`],
  [`${HOME}\\Desktop\\work`]: [`${HOME}\\Desktop\\work\\Invoices`],
  [`${HOME}\\Documents`]: [`${HOME}\\Documents\\notes`]
}
const listDirs = async (d: string): Promise<string[]> => TREE[d] ?? []

test('known folders, drives, a folder found by name; the rest dropped', async () => {
  expect(
    await resolveFolders(['다운로드', 'D 드라이브', '하루시험', '없는폴더'], { known, listDirs, home: HOME })
  ).toEqual([`${HOME}\\Downloads`, 'D:\\', `${HOME}\\Desktop\\하루시험`])
})

test('spaces, "폴더" and case do not matter; two levels down; no duplicates', async () => {
  expect(
    await resolveFolders(['바탕 화면 폴더', '사진', 'invoices', '하루시험 폴더', '하루시험', 'e:'], {
      known,
      listDirs,
      home: HOME
    })
  ).toEqual([`${HOME}\\Desktop`, `${HOME}\\Pictures`, `${HOME}\\Desktop\\work\\Invoices`, `${HOME}\\Desktop\\하루시험`, 'E:\\'])
  expect(await resolveFolders(['D드라이브'], { known, listDirs, home: HOME })).toEqual(['D:\\'])
})

test('absolute paths: kept outside system folders and other users, dropped there', async () => {
  expect(
    await resolveFolders(
      ['D:\\사진\\2026', 'C:\\Windows\\System32', 'C:\\Program Files\\x', 'C:\\ProgramData', 'C:\\Users\\other\\Desktop', `${HOME}\\Music`],
      { known, listDirs, home: HOME }
    )
  ).toEqual(['D:\\사진\\2026', `${HOME}\\Music`])
})

test('a failing folder listing is a miss, not an error; at most 5', async () => {
  const broken = async (): Promise<string[]> => {
    throw new Error('denied')
  }
  expect(await resolveFolders(['하루시험'], { known, listDirs: broken, home: HOME })).toEqual([])
  expect(
    (await resolveFolders(['D 드라이브', 'E 드라이브', 'F 드라이브', 'G 드라이브', 'H 드라이브', 'I 드라이브'], { known, listDirs, home: HOME }))
      .length
  ).toBe(5)
})
