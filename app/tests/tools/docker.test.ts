import { describe, expect, test } from 'vitest'
import { createDockerTools } from '../../src/main/tools/docker'
import type { Exec, ExecResult } from '../../src/main/shell'

const ps = [
  { Names: 'postgres', State: 'running', Status: 'Up 2 hours', Ports: '0.0.0.0:5432->5432/tcp' },
  { Names: 'redis-cache', State: 'exited', Status: 'Exited (0) 3 days ago', Ports: '' }
]
  .map((o) => JSON.stringify(o))
  .join('\n')

function fake(results: Record<string, ExecResult>, fallback: ExecResult = { stdout: '', stderr: '', code: 0 }) {
  const calls: string[] = []
  const exec: Exec = async (file, args) => {
    const cmd = [file, ...args].join(' ')
    calls.push(cmd)
    return results[cmd] ?? fallback
  }
  return { exec, calls }
}
const LIST = 'docker ps -a --format {{json .}}'

describe('docker', () => {
  test('list: a card of containers', async () => {
    const f = fake({ [LIST]: { stdout: ps + '\n', stderr: '', code: 0 } })
    const o = await createDockerTools(f.exec, { safeMode: () => true }).list()
    expect(o).toEqual({
      present: {
        kind: 'card',
        title: '컨테이너 2개',
        rows: [
          { label: 'postgres', value: 'Up 2 hours · 0.0.0.0:5432->5432/tcp' },
          { label: 'redis-cache', value: 'Exited (0) 3 days ago' }
        ]
      }
    })
  })

  test('list: none, or Docker missing or stopped', async () => {
    expect(await createDockerTools(fake({ [LIST]: { stdout: '', stderr: '', code: 0 } }).exec, { safeMode: () => true }).list()).toEqual({
      present: { kind: 'bubble', text: '컨테이너가 없어요' }
    })
    const down = fake({
      [LIST]: { stdout: '', stderr: 'error during connect: this error may indicate that the docker daemon is not running', code: 1 }
    })
    expect(await createDockerTools(down.exec, { safeMode: () => true }).list()).toEqual({
      present: { kind: 'bubble', text: 'Docker가 없거나 꺼져 있어요' }
    })
    const missing = fake({ [LIST]: { stdout: '', stderr: 'spawn docker ENOENT', code: 1 } })
    expect(await createDockerTools(missing.exec, { safeMode: () => true }).list()).toEqual({
      present: { kind: 'bubble', text: 'Docker가 없거나 꺼져 있어요' }
    })
  })

  test('start: the name from the list, exactly, ignoring case, or the one close name', async () => {
    const f = fake({ [LIST]: { stdout: ps, stderr: '', code: 0 } })
    const t = createDockerTools(f.exec, { safeMode: () => true })
    expect(await t.start('postgres')).toEqual({ present: { kind: 'bubble', text: 'postgres 컨테이너를 켰어요' }, ok: true })
    expect(await t.start('Postgres')).toMatchObject({ ok: true })
    expect(await t.start('postgress')).toMatchObject({ present: { text: 'postgres 컨테이너를 켰어요' } })
    expect(f.calls.filter((c) => c.startsWith('docker start'))).toEqual([
      'docker start postgres',
      'docker start postgres',
      'docker start postgres'
    ])
    expect(await t.start('mysql')).toEqual({ present: { kind: 'bubble', text: "'mysql' 컨테이너가 없어요" }, miss: true })
  })

  test('stop asks first in safe mode; yes stops it', async () => {
    const f = fake({ [LIST]: { stdout: ps, stderr: '', code: 0 } })
    const o = await createDockerTools(f.exec, { safeMode: () => true }).stop('postgres')
    expect('confirm' in o).toBe(true)
    if (!('confirm' in o)) return
    expect(o.confirm.prompt).toMatchObject({ kind: 'card', title: 'postgres 컨테이너를 끌까요?' })
    expect(f.calls).not.toContain('docker stop postgres')
    expect(await o.confirm.run()).toEqual({ present: { kind: 'bubble', text: 'postgres 컨테이너를 껐어요' }, ok: true })
    expect(f.calls).toContain('docker stop postgres')
  })

  test('stop without safe mode runs at once', async () => {
    const f = fake({ [LIST]: { stdout: ps, stderr: '', code: 0 } })
    expect(await createDockerTools(f.exec, { safeMode: () => false }).stop('postgres')).toMatchObject({ ok: true })
    expect(f.calls).toContain('docker stop postgres')
  })
})

test('a container name said in Hangul: 포스트그레스 → postgres, 레디스 → redis', async () => {
  const list = ['postgres', 'redis'].map((n) => JSON.stringify({ Names: n, Status: 'Up', Ports: '' })).join('\n')
  const f = fake({ [LIST]: { stdout: list, stderr: '', code: 0 } })
  const t = createDockerTools(f.exec, { safeMode: () => false })
  expect(await t.start('포스트그레스')).toMatchObject({ present: { text: 'postgres 컨테이너를 켰어요' } })
  expect(await t.stop('레디스')).toMatchObject({ present: { text: 'redis 컨테이너를 껐어요' } })
})
