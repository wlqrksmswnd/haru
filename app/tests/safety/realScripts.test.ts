import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, test } from 'vitest'
import { classifyCommand } from '../../src/main/safety/policy'
import type { Exec } from '../../src/main/shell'
import { findPortOwner, killProcessTree, processChain } from '../../src/main/tools/ports'
import { launchAppTool } from '../../src/main/tools/apps'
import { showClaudeTool } from '../../src/main/claude/window'

/** The commands Haru's own tools send must pass the guard as they do today. */
test("Haru's own scripts: lookups read, taskkill ask, nothing blocked", async () => {
  const calls: [string, string[]][] = []
  const exec: Exec = async (file, args) => (calls.push([file, args]), { stdout: '', stderr: '', code: 0 })
  await findPortOwner(exec, 3000)
  await processChain(exec, 1234)
  await showClaudeTool(exec).catch(() => {})
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haru-apps-'))
  fs.writeFileSync(path.join(dir, "Ap(p) = rd's.lnk"), '')
  await launchAppTool(exec, "Ap(p) = rd's", [dir])
  const reads = calls.map(([f, a]) => classifyCommand(f, a).class)
  expect(reads.length).toBeGreaterThanOrEqual(4)
  expect(reads.every((c) => c === 'read')).toBe(true)
  calls.length = 0
  await killProcessTree(exec, 42).catch(() => {})
  expect(calls.map(([f, a]) => classifyCommand(f, a).class)).toEqual(['ask'])
})
