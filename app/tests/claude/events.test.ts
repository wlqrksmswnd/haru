import { expect, test } from 'vitest'
import { claudeEventText, parseClaudeEvent } from '../../src/main/claude/events'

test('stop → done with folder name', () => {
  expect(
    parseClaudeEvent('/haru-notify/stop', { cwd: 'C:\\Users\\me\\Desktop\\Haru', session_id: 'x' })
  ).toEqual({
    kind: 'done',
    project: 'Haru'
  })
  expect(parseClaudeEvent('/haru-notify/stop', { cwd: 'C:/work/blog/' })).toEqual({
    kind: 'done',
    project: 'blog'
  })
})

test('permission notification with tool', () => {
  expect(
    parseClaudeEvent('/haru-notify/notification', {
      cwd: 'C:\\p\\blog',
      message: 'Claude needs your permission to use Bash'
    })
  ).toEqual({ kind: 'permission', project: 'blog', tool: 'Bash' })
  expect(
    parseClaudeEvent('/haru-notify/notification', {
      cwd: 'C:\\p\\blog',
      message: 'Permission required'
    })
  ).toEqual({ kind: 'permission', project: 'blog' })
})

test('idle notification ignored', () => {
  expect(
    parseClaudeEvent('/haru-notify/notification', {
      cwd: 'C:\\p\\blog',
      message: 'Claude is waiting for your input'
    })
  ).toBeNull()
  expect(parseClaudeEvent('/haru-notify/notification', {})).toBeNull()
  expect(parseClaudeEvent('/haru-notify/other', { cwd: 'C:\\p' })).toBeNull()
  expect(parseClaudeEvent('/haru-notify/stop', 'not an object')).toBeNull()
})

test('no cwd → Claude Code', () => {
  expect(parseClaudeEvent('/haru-notify/stop', {})).toEqual({
    kind: 'done',
    project: 'Claude Code'
  })
})

test('texts', () => {
  expect(claudeEventText({ kind: 'done', project: 'blog' })).toBe('blog: Claude Code 작업 끝났어요')
  expect(claudeEventText({ kind: 'permission', project: 'blog', tool: 'Bash' })).toBe(
    'blog: Claude Code가 Bash 실행 확인을 기다려요'
  )
  expect(claudeEventText({ kind: 'permission', project: 'blog' })).toBe(
    'blog: Claude Code가 확인을 기다려요'
  )
})

test('without a folder name the notice has no prefix', () => {
  expect(claudeEventText({ kind: 'done', project: 'Claude Code' })).toBe(
    'Claude Code 작업 끝났어요'
  )
  expect(claudeEventText({ kind: 'permission', project: 'Claude Code', tool: 'Bash' })).toBe(
    'Claude Code가 Bash 실행 확인을 기다려요'
  )
})
