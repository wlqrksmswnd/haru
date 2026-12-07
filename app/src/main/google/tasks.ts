import type { GoogleClient } from './client'

/**
 * Google Tasks (stage 3.5-4): "할 일에 우유 사기 추가해줘", "할 일 보여줘". The permission is
 * optional at sign-in: without it these say how to grant it, and Gmail·Calendar stay connected.
 */
export const TASKS_SCOPE = 'https://www.googleapis.com/auth/tasks'
const TASKS = 'https://tasks.googleapis.com/tasks/v1/lists/@default/tasks'
const NO_TITLE = '(제목 없음)'

/** due: YYYY-MM-DD (Tasks keeps only the date), or null. */
export type TaskItem = { id: string; title: string; due: string | null }
export type Tasks = { list(): Promise<TaskItem[]>; add(title: string): Promise<void> }

const LIST = '(?:할\\s*일|투두)\\s*(?:목록|리스트)?'
const VERB = '(?:추가|넣어|저장|등록)(?:해)?\\s*(?:줘|주세요|줄래)?'
const ADD_FIRST = new RegExp(`^${LIST}\\s*에\\s*(.+?)\\s*(?:을|를)?\\s*${VERB}$`)
const ADD_LAST = new RegExp(`^(.+?)\\s*(?:을|를)?\\s*${LIST}\\s*에\\s*${VERB}$`)
const QUERY = new RegExp(`^${LIST}\\s*(?:뭐|있|보여|확인|알려|남)`)

function normalize(text: string): string {
  return text.trim().replace(/[.?!~]+$/, '').trim().replace(/\s+/g, ' ')
}

/** The title of a to-do to add, or null. */
export function parseAddTask(text: string): string | null {
  const t = normalize(text)
  const m = t.match(ADD_FIRST) ?? t.match(ADD_LAST)
  const title = m?.[1].trim() ?? ''
  return title && !/^(추가|넣어|저장|등록)/.test(title) ? title : null
}

export function isTaskQuery(text: string): boolean {
  const t = normalize(text)
  return QUERY.test(t) && !/(앱|켜|추가|넣어)/.test(t)
}

type Item = { id: string; title?: string; due?: string }

export function createTasks(c: Pick<GoogleClient, 'get' | 'post'>): Tasks {
  return {
    async list() {
      const q = new URLSearchParams({ showCompleted: 'false', maxResults: '10' })
      const r = await c.get<{ items?: Item[] }>(`${TASKS}?${q}`)
      return (r.items ?? []).map((i) => ({
        id: i.id,
        title: i.title?.trim() || NO_TITLE,
        due: typeof i.due === 'string' ? i.due.slice(0, 10) : null
      }))
    },
    async add(title) {
      await c.post(TASKS, { title })
    }
  }
}
