/**
 * Pure helpers that turn an activity into display text (tool name, input summary, diff stats).
 * Moved out of TurnCard.tsx unchanged so the row components can share them.
 */
import i18n from 'i18next'
import { normalizePath, pathStartsWith, stripPathPrefix } from '@nexgile/core/utils'
import { parseDiffFromFile, type FileContents } from '@pierre/diffs'
import { fileNameOfPath } from '../../../lib/file-name'
import { getDiffStats, getUnifiedDiffStats } from '../../code-viewer'
import type { ActivityItem } from '../TurnCard'

/**
 * Simple markdown stripping for preview text.
 * Removes markdown syntax to show plain text preview.
 * Code block content is preserved as plain text.
 */
export function stripMarkdown(text: string): string {
  return text
    // Extract content from fenced code blocks (remove ``` and optional language)
    .replace(/```(?:\w+)?\n?([\s\S]*?)```/g, '$1')
    // Extract content from inline code
    .replace(/`([^`]+)`/g, '$1')
    // Remove headers
    .replace(/^#{1,6}\s+/gm, '')
    // Remove bold/italic
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    // Remove links
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    // Remove images
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
    // Remove blockquotes
    .replace(/^>\s+/gm, '')
    // Remove horizontal rules
    .replace(/^---+$/gm, '')
    // Collapse whitespace
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * The lines a step added and removed: what the server measured against the file's baseline
 * (a Write that rewrote an existing file), else what its input shows (`computeEditWriteDiffStats`).
 */
export function activityDiffStats(activity: Pick<ActivityItem, 'toolName' | 'toolInput' | 'diffStats'>): { additions: number; deletions: number } | null {
  return activity.diffStats ?? computeEditWriteDiffStats(activity.toolName, activity.toolInput)
}

/**
 * A replaced text is a piece out of the middle of a file, and mostly stops before the end of its last line. Compared
 * as a whole file, "x" and "x, then more lines" would differ in the line "x" too: one line added and one removed too many.
 */
function asLines(piece: string): string {
  return piece === '' || piece.endsWith('\n') ? piece : `${piece}\n`
}

/**
 * Compute diff stats for Edit/Write tool inputs.
 * Uses @pierre/diffs for accurate line-by-line diff calculation.
 *
 * Supports both:
 * - Claude Code format: { file_path, old_string, new_string }
 * - Codex format: { changes: Array<{ path, kind, diff }> }
 *
 * @param toolName - 'Edit' or 'Write'
 * @param toolInput - The tool input containing old_string/new_string (Edit) or content (Write)
 * @returns { additions, deletions } or null if not applicable
 */
export function computeEditWriteDiffStats(
  toolName: string | undefined,
  toolInput: Record<string, unknown> | undefined
): { additions: number; deletions: number } | null {
  if (!toolInput) return null

  if (toolName === 'Edit') {
    // Pi sends every replacement in edits[]; the flat fields mirror only the first.
    if (Array.isArray(toolInput.edits) && toolInput.edits.length > 0) {
      return toolInput.edits.reduce((total, edit) => {
        const stats = computeEditWriteDiffStats('Edit', { old_string: edit.oldText, new_string: edit.newText })
        return { additions: total.additions + (stats?.additions ?? 0), deletions: total.deletions + (stats?.deletions ?? 0) }
      }, { additions: 0, deletions: 0 })
    }
    // Check for Codex format: { changes: Array<{ path, kind, diff }> }
    if (toolInput.changes && Array.isArray(toolInput.changes)) {
      let totalAdditions = 0
      let totalDeletions = 0
      for (const change of toolInput.changes as Array<{ path?: string; diff?: string }>) {
        if (change.diff) {
          const stats = getUnifiedDiffStats(change.diff, change.path || 'file')
          if (stats) {
            totalAdditions += stats.additions
            totalDeletions += stats.deletions
          }
        }
      }
      if (totalAdditions === 0 && totalDeletions === 0) return null
      return { additions: totalAdditions, deletions: totalDeletions }
    }

    // Claude Code format: { file_path, old_string, new_string }
    const oldString = (toolInput.old_string as string) ?? ''
    const newString = (toolInput.new_string as string) ?? ''
    if (!oldString && !newString) return null

    const oldFile: FileContents = { name: 'file', contents: asLines(oldString), lang: 'text' }
    const newFile: FileContents = { name: 'file', contents: asLines(newString), lang: 'text' }
    const fileDiff = parseDiffFromFile(oldFile, newFile)
    return getDiffStats(fileDiff)
  }

  if (toolName === 'Write') {
    const content = (toolInput.content as string) ?? ''
    if (!content) return null

    // For Write, everything is an addition (new file content)
    const oldFile: FileContents = { name: 'file', contents: '', lang: 'text' }
    const newFile: FileContents = { name: 'file', contents: content, lang: 'text' }
    const fileDiff = parseDiffFromFile(oldFile, newFile)
    return getDiffStats(fileDiff)
  }

  return null
}

/** The app's own tools, as the agent is given them: `mcp__session__dev_server`, `_bash` (its script sandbox). */
const APP_TOOL = /^(?:mcp__session__|_)/

/** `report_to_project` as words: the names of the app's own tools are not for a person to read. */
function toolNameInWords(name: string): string {
  return name.replace(/_+/g, ' ').trim().replace(/(^| )[a-z]/g, letter => letter.toUpperCase())
}

/** What a step used, in a line about it: the name it was given, its source's name, or its tool's. */
export function activityToolName(activity: Pick<ActivityItem, 'displayName' | 'toolDisplayMeta' | 'toolName'>): string {
  return activity.displayName || activity.toolDisplayMeta?.displayName || (activity.toolName ? getToolDisplayName(activity.toolName) : '')
}

/** A tool as a permission request names it: the app's own in words, another server's with the server it is of. */
export function permissionToolName(name: string): string {
  const [, server, tool] = name.match(/^mcp__(.+?)__(.+)$/) ?? []
  return server && tool && server !== 'session' ? `${tool} (${server})` : getToolDisplayName(name)
}

/** Get display name for a tool (strip MCP prefixes, apply friendly names) */
export function getToolDisplayName(name: string): string {
  const stripped = name.replace(/^mcp__.+?__/, '')

  // Friendly display names for specific tools
  const displayNames: Record<string, string> = {
    'TodoWrite': 'Todo List Updated',
    'set_session_labels': 'Set Session Labels',
    'set_session_status': 'Set Session Status',
    'get_session_info': 'Get Session Info',
    'list_sessions': 'List Sessions',
    'archive_session': 'Archive Session',
    'create_task': 'Create Task',
    'project_memory_append': 'Add Workstream Note',
    'project_library_save': 'Save to Workstream Library',
    'report_to_project': 'Report to Workstream',
    'done_when_progress': 'Update Checklist',
    'report_step': 'Report a Step',
    'report_incident': 'Report on the Alarm',
    'measure': 'Keep a Number',
    'try_it_out': 'Try It Out',
    'try_result': 'Record a Result',
    'try_command': 'Try a Command',
    'ask_followup_question': 'Ask a Question',
    'script_sandbox': 'Run a Script',
    'memory_read': 'Read Memory',
    'update_folder_instructions': 'Update Folder Instructions',
    'list_background_tasks': 'List Background Tasks',
    'nxgraph_explore': 'Explore Code Graph',
    'nxgraph_callers': 'Find Callers',
    'nxgraph_callees': 'Find Callees',
    'nxgraph_impact': 'Check Change Impact',
    'code_history': 'Look Up Code History',
    'read_repository_wiki': 'Read the Wiki',
    'database_list': 'List Databases',
    'database_describe': 'Look at a Database',
    'database_estimate': 'Estimate a Question',
    'database_ask': 'Ask a Database',
    'database_notes': 'Read Notes on a Database',
    'database_propose_note': 'Propose a Note',
    'database_answer': 'Put the Answer Together',
    'failed_checks': 'Read Failed Checks',
    'fetch_large_file': 'Fetch Large File',
    'look_at_3d_model': 'Look at 3D Model',
    'ask_helpers': 'Ask Helpers',
    'send_agent_message': 'Send Agent Message',
    'spawn_session': 'Spawn Session',
    'switch_mode': 'Switch Mode',
    'new_task': 'New Task',
    'new_parallel_tasks': 'New Parallel Tasks',
    'batch_start_workers': 'Start Batch Workers',
    'message_task': 'Message Task',
    'attempt_completion': 'Attempt Completion',
    'source_list_resources': 'List Source Resources',
    'source_read_resource': 'Read Source Resource',
    'source_list_prompts': 'List Source Prompts',
    'source_get_prompt': 'Get Source Prompt',
  }

  return displayNames[stripped] || (APP_TOOL.test(name) ? toolNameInWords(stripped) : stripped)
}

/**
 * Strip session/workspace folder paths from file paths for cleaner display.
 * Only strips paths that match the current session folder path.
 * Example: /path/to/sessions/260121-foo/plans/file.md → plans/file.md
 */
export function stripSessionFolderPath(filePath: string, sessionFolderPath?: string): string {
  if (!sessionFolderPath) return filePath

  // Get workspace path (parent of sessions folder)
  // sessionFolderPath: /path/workspaces/{uuid}/sessions/{sessionId}
  const workspacePath = normalizePath(sessionFolderPath).replace(/\/sessions\/[^/]+$/, '')

  // Try session folder first (more specific)
  if (pathStartsWith(filePath, sessionFolderPath)) {
    return stripPathPrefix(filePath, sessionFolderPath)
  }

  // Then try workspace folder
  if (pathStartsWith(filePath, workspacePath)) {
    return stripPathPrefix(filePath, workspacePath)
  }

  return filePath
}

/** Format tool input as a concise summary - CSS truncate handles overflow */
export function formatToolInput(
  input?: Record<string, unknown>,
  toolName?: string,
  sessionFolderPath?: string
): string {
  if (!input || Object.keys(input).length === 0) return ''

  // For call_llm: model shown as badge, prompt duplicates intent
  if (toolName === 'mcp__session__call_llm') return ''
  // For decide: state/questions JSON is noise in a one-line summary; the intent
  // (and the overlay) carry the meaning
  if (toolName === 'mcp__session__decide') return ''

  const parts: string[] = []

  // For Edit/Write tools, only show file_path (skip old_string, new_string, replace_all, content)
  const isEditOrWrite = toolName === 'Edit' || toolName === 'Write'

  // Handle Codex format: { changes: Array<{ path, kind, diff }> }
  // Extract path from first change if present
  if (isEditOrWrite && input.changes && Array.isArray(input.changes)) {
    const firstChange = input.changes[0] as { path?: string } | undefined
    if (firstChange?.path) {
      const pathStr = stripSessionFolderPath(firstChange.path, sessionFolderPath)
      parts.push(pathStr)
    }
    return parts.join(' ')
  }

  for (const [key, value] of Object.entries(input)) {
    // Skip meta fields and description (shown separately)
    if (key === '_intent' || key === 'description' || value === undefined || value === null) continue

    // For Edit/Write tools, only include file_path
    if (isEditOrWrite && key !== 'file_path') continue

    let valStr = typeof value === 'string'
      ? value.replace(/\s+/g, ' ').trim()
      : JSON.stringify(value)

    // Strip session/workspace paths from file_path for Edit/Write tools
    if (isEditOrWrite && key === 'file_path' && typeof value === 'string') {
      valStr = stripSessionFolderPath(valStr, sessionFolderPath)
    }

    parts.push(valStr)
    if (parts.length >= 2) break // Max 2 values
  }
  return parts.join(' ')
}

/**
 * Extract the action portion from an LLM-provided displayName by stripping
 * a matching icon/tool prefix.
 *
 * Examples:
 *   extractActionFromDisplayName("Git", "Git Status")  → "Status"
 *   extractActionFromDisplayName("npm", "Install Deps") → "Install Deps"
 *   extractActionFromDisplayName("Git", "Check Branch")  → "Check Branch"
 */
function extractActionFromDisplayName(iconName: string, llmName: string): string {
  // If LLM name starts with the icon name, strip the prefix to get the action
  // "Git Status" with icon "Git" → "Status"
  if (llmName.toLowerCase().startsWith(iconName.toLowerCase() + ' ')) {
    return llmName.slice(iconName.length + 1).trim()
  }
  // Otherwise use the full LLM name as the action
  // "Install Dependencies" with icon "npm" → "Install Dependencies"
  return llmName
}

/**
 * Format tool display using embedded toolDisplayMeta.
 * toolDisplayMeta is set at storage time in the main process and includes:
 * - displayName: Human-readable name
 * - iconDataUrl: Base64-encoded icon (for skills/sources)
 * - description: Brief description
 * - category: 'skill' | 'source' | 'native' | 'mcp'
 */
export function formatToolDisplay(
  activity: ActivityItem
): { name: string; icon?: string; description?: string } {
  const { toolName, displayName, toolInput, toolDisplayMeta } = activity

  // Primary: Use embedded toolDisplayMeta (works in both Electron and viewer)
  if (toolDisplayMeta) {
    // For MCP tools, append the tool slug to the source name
    if (toolName?.startsWith('mcp__') && toolDisplayMeta.category === 'source') {
      const parts = toolName.match(/^mcp__([^_]+)__(.+)$/)
      if (parts) {
        const toolSlug = parts[2]
        return {
          name: `${toolDisplayMeta.displayName}: ${toolSlug}`,
          icon: toolDisplayMeta.iconDataUrl,
          description: toolDisplayMeta.description,
        }
      }
    }

    // For Bash commands with LLM-provided displayName: merge icon name + action
    // e.g., icon "Git" + LLM "Git Status" → "Git: Status"
    // e.g., icon "npm" + LLM "Install Dependencies" → "npm: Install Dependencies"
    // Special case: for generic "Terminal", show only the action
    // e.g., icon "Terminal" + LLM "Install Dependencies" → "Install Dependencies"
    if (toolName === 'Bash' && displayName) {
      const iconName = toolDisplayMeta.displayName
      const action = extractActionFromDisplayName(iconName, displayName)
      return {
        name: iconName.toLowerCase() === 'terminal' ? action : `${iconName}: ${action}`,
        icon: toolDisplayMeta.iconDataUrl,
        description: toolDisplayMeta.description,
      }
    }

    // For native tools with LLM-provided displayName: use the LLM's name
    // This gives semantic names like "Read Config" instead of generic "Read"
    if (displayName && toolDisplayMeta.category === 'native') {
      return {
        name: displayName,
        icon: toolDisplayMeta.iconDataUrl,
        description: toolDisplayMeta.description,
      }
    }

    return {
      name: toolDisplayMeta.displayName,
      icon: toolDisplayMeta.iconDataUrl,
      description: toolDisplayMeta.description,
    }
  }

  // Fallback for Skill tool without toolDisplayMeta (legacy sessions)
  if (toolName === 'Skill' && toolInput?.skill) {
    const skillId = String(toolInput.skill)
    // Extract slug from qualified name (workspaceId:slug) for display
    const colonIdx = skillId.indexOf(':')
    const slug = colonIdx > 0 ? skillId.slice(colonIdx + 1) : skillId
    return { name: slug }
  }

  // Final fallback: Use LLM-generated displayName or tool name
  const name = displayName || (toolName ? getToolDisplayName(toolName) : i18n.t('turnCard.processing'))
  return { name }
}

/**
 * File name shown next to Edit/Write (when they have diff stats) and Read rows — the same
 * condition as the former filename badge. Supports Claude Code (`file_path`) and Codex
 * (`changes[0].path`) inputs.
 */
export function getActivityFileName(
  activity: ActivityItem,
  hasDiffStats: boolean
): string | undefined {
  const input = activity.toolInput
  if (!input) return undefined
  if (!hasDiffStats && activity.toolName !== 'Read') return undefined
  if (typeof input.file_path === 'string') {
    return fileNameOfPath(input.file_path)
  }
  if (hasDiffStats && Array.isArray(input.changes)) {
    const firstChange = input.changes[0] as { path?: string } | undefined
    if (firstChange?.path) return fileNameOfPath(firstChange.path)
  }
  return undefined
}
