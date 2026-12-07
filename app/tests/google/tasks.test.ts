import { expect, test, vi } from 'vitest'
import { createTasks, isTaskQuery, parseAddTask } from '../../src/main/google/tasks'

test('parseAddTask: the title between "할 일에" and the verb', () => {
  expect(parseAddTask('할 일에 우유 사기 추가해줘')).toBe('우유 사기')
  expect(parseAddTask('우유 사기 할 일에 넣어줘')).toBe('우유 사기')
  expect(parseAddTask('할일 목록에 보고서 쓰기 추가')).toBe('보고서 쓰기')
  expect(parseAddTask('투두에 장보기 추가해줘')).toBe('장보기')
  for (const t of ['할 일 앱 켜줘', '내일 3시 회의 일정 추가해줘', '할 일에 추가해줘']) expect(parseAddTask(t)).toBeNull()
})

test('isTaskQuery', () => {
  for (const t of ['할 일 보여줘', '할 일 뭐 있어?', '투두 보여줘', '할일 목록 알려줘']) expect(isTaskQuery(t)).toBe(true)
  for (const t of ['오늘 일정 보여줘', '할 일에 우유 사기 추가해줘', '할 일 앱 켜줘']) expect(isTaskQuery(t)).toBe(false)
})

test('list and add on the default list', async () => {
  const get = vi.fn(async () => ({ items: [{ id: 't1', title: '우유 사기', due: '2026-12-08T00:00:00.000Z' }, { id: 't2', title: '' }] }))
  const post = vi.fn(async () => ({}))
  const tasks = createTasks({ get, post })
  expect(await tasks.list()).toEqual([
    { id: 't1', title: '우유 사기', due: '2026-12-08' },
    { id: 't2', title: '(제목 없음)', due: null }
  ])
  expect(get).toHaveBeenCalledWith('https://tasks.googleapis.com/tasks/v1/lists/@default/tasks?showCompleted=false&maxResults=10')
  await tasks.add('장보기')
  expect(post).toHaveBeenCalledWith('https://tasks.googleapis.com/tasks/v1/lists/@default/tasks', { title: '장보기' })
})
