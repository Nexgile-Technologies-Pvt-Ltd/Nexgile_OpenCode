/**
 * What the session details panel lists, read from the chat's messages: the files it created or
 * changed (Outputs) and its latest to-do list (Plan). Pure, so the panel and its tests agree.
 */
import type { Message } from '../../../../shared/types'

export interface OutputFile {
  /** The path the tool was given, made absolute against the chat's folder when it was relative */
  path: string
  name: string
  /** It was written whole (a new file, or a rewrite) at least once */
  written: boolean
}

const EDIT_TOOLS = new Set(['edit', 'multiedit', 'notebookedit'])
const WRITE_TOOLS = new Set(['write'])

function fileOf(input: Record<string, unknown> | undefined): string | undefined {
  if (!input) return undefined
  for (const key of ['file_path', 'notebook_path', 'path']) {
    const value = input[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  const first = Array.isArray(input.changes) ? (input.changes[0] as { path?: unknown } | undefined) : undefined
  return typeof first?.path === 'string' ? first.path : undefined
}

function isAbsolute(path: string): boolean {
  return /^([a-zA-Z]:[\\/]|[\\/]|~)/.test(path)
}

function baseName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] ?? path
}

/**
 * The files the chat's own steps created or changed, in the order they were first touched, as
 * Claude Code lists them under Outputs. Failed edits changed nothing and are left out.
 */
export function sessionOutputFiles(messages: readonly Message[], workingDirectory?: string): OutputFile[] {
  const files = new Map<string, OutputFile>()
  for (const message of messages) {
    if (message.role !== 'tool' || message.isError || !message.toolName) continue
    const tool = message.toolName.toLowerCase()
    const written = WRITE_TOOLS.has(tool)
    if (!written && !EDIT_TOOLS.has(tool)) continue
    // A call still running may yet fail
    if (message.toolStatus !== 'completed' && message.toolResult === undefined) continue
    const raw = fileOf(message.toolInput)
    if (!raw) continue
    const path = !isAbsolute(raw) && workingDirectory
      ? `${workingDirectory.replace(/[\\/]+$/, '')}/${raw.replace(/^\.[\\/]/, '')}`
      : raw
    const key = path.replace(/\\/g, '/').toLowerCase()
    const existing = files.get(key)
    if (existing) {
      if (written) existing.written = true
      continue
    }
    files.set(key, { path, name: baseName(path), written })
  }
  return [...files.values()]
}

export interface PlanItem {
  content: string
  status: 'pending' | 'in_progress' | 'completed'
  /** Present tense, shown while it is the item under way ("Running the tests") */
  activeForm?: string
}

/** A plan's items as one string: a closed Plan column opens again for a new list, not for a tick */
export function planSignature(items: readonly PlanItem[]): string {
  return items.map(item => item.content).join('\n')
}

/** The chat's latest to-do list (TodoWrite; Pi's update_todo_list arrives as TodoWrite too) */
export function latestPlan(messages: readonly Message[]): PlanItem[] {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]!
    if (message.role !== 'tool' || message.toolName !== 'TodoWrite' || message.isError) continue
    const todos = message.toolInput?.todos
    if (!Array.isArray(todos)) continue
    return todos
      .filter((todo): todo is { content: string; status?: string; activeForm?: string } =>
        !!todo && typeof (todo as { content?: unknown }).content === 'string')
      .map(todo => ({
        content: todo.content,
        status: todo.status === 'completed' || todo.status === 'in_progress' ? todo.status : 'pending',
        ...(typeof todo.activeForm === 'string' && todo.activeForm.trim() ? { activeForm: todo.activeForm } : {}),
      }))
  }
  return []
}
