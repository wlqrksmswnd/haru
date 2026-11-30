import type { Project } from '../context/projects'
import type { ToolOutcome } from '../commands/types'
import type { Exec } from '../shell'

export async function openProjectTool(exec: Exec, project: Project): Promise<ToolOutcome> {
  const r = await exec('cmd.exe', ['/c', 'code', project.path])
  const text = r.code === 0 ? `${project.name} 열었어요` : 'VS Code를 열지 못했어요'
  return { present: { kind: 'bubble', text } }
}
