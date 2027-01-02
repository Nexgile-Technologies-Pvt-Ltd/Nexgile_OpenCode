/**
 * Pure helpers that turn an activity into display text (tool name, input summary, diff stats).
 * Moved out of TurnCard.tsx unchanged so the row components can share them.
 */
import i18n from 'i18next'
import { normalizePath, pathStartsWith, stripPathPrefix } from '@nexgile/core/utils'
import { parseDiffFromFile, type FileContents } from '@pierre/diffs'
import { fileNameOfPath } from '../../../lib/file-name'
import { getDiffStats, getUnifiedDiffStats } from '../../code-viewer/diff-stats'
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
    'TodoWrite': i18n.t('toolNames.todoListUpdated'),
    'set_session_labels': i18n.t('toolNames.setSessionLabels'),
    'set_session_status': i18n.t('toolNames.setSessionStatus'),
    'get_session_info': i18n.t('toolNames.getSessionInfo'),
    'list_sessions': i18n.t('toolNames.listSessions'),
    'archive_session': i18n.t('toolNames.archiveSession'),
    'create_task': i18n.t('toolNames.createTask'),
    'project_memory_append': i18n.t('toolNames.addWorkstreamNote'),
    'project_library_save': i18n.t('toolNames.saveToWorkstreamLibrary'),
    'report_to_project': i18n.t('toolNames.reportToWorkstream'),
    'done_when_progress': i18n.t('toolNames.updateChecklist'),
    'report_step': i18n.t('toolNames.reportAStep'),
    'report_incident': i18n.t('toolNames.reportOnTheAlarm'),
    'measure': i18n.t('toolNames.measure'),
    'try_it_out': i18n.t('toolNames.tryItOut'),
    'try_result': i18n.t('toolNames.recordAResult'),
    'try_command': i18n.t('toolNames.tryACommand'),
    'ask_followup_question': i18n.t('toolNames.askAQuestion'),
    'script_sandbox': i18n.t('toolNames.runAScript'),
    'memory_read': i18n.t('toolNames.readMemory'),
    'update_folder_instructions': i18n.t('toolNames.updateFolderInstructions'),
    'list_background_tasks': i18n.t('toolNames.listBackgroundTasks'),
    'nxgraph_explore': i18n.t('toolNames.exploreCodeGraph'),
    'nxgraph_callers': i18n.t('toolNames.findCallers'),
    'nxgraph_callees': i18n.t('toolNames.findCallees'),
    'nxgraph_impact': i18n.t('toolNames.checkChangeImpact'),
    'code_history': i18n.t('toolNames.lookUpCodeHistory'),
    'read_repository_wiki': i18n.t('toolNames.readTheWiki'),
    'computer_folders': i18n.t('toolNames.computerFolders'),
    'computer_list': i18n.t('toolNames.computerList'),
    'computer_read': i18n.t('toolNames.computerRead'),
    'computer_search': i18n.t('toolNames.computerSearch'),
    'computer_write': i18n.t('toolNames.computerWrite'),
    'computer_run': i18n.t('toolNames.computerRun'),
    'database_list': i18n.t('toolNames.listDatabases'),
    'database_describe': i18n.t('toolNames.lookAtADatabase'),
    'database_estimate': i18n.t('toolNames.estimateAQuestion'),
    'database_ask': i18n.t('toolNames.askADatabase'),
    'database_notes': i18n.t('toolNames.readNotesOnADatabase'),
    'database_propose_note': i18n.t('toolNames.proposeANote'),
    'database_answer': i18n.t('toolNames.putTheAnswerTogether'),
    'company_map_search': i18n.t('toolNames.searchTheCompanyMap'),
    'company_map_read': i18n.t('toolNames.readTheCompanyMap'),
    'data_ask': i18n.t('toolNames.askTheSources'),
    'company_map_ask': i18n.t('toolNames.askTheCompanyMap'),
    'failed_checks': i18n.t('toolNames.readFailedChecks'),
    'review_comments': i18n.t('toolNames.readReviewComments'),
    'answer_review': i18n.t('toolNames.answerReviewComments'),
    'fetch_large_file': i18n.t('toolNames.fetchLargeFile'),
    'save_in_editor': i18n.t('toolNames.saveInEditor'),
    'look_at_3d_model': i18n.t('toolNames.lookAt3dModel'),
    'phone_tool': i18n.t('toolNames.phoneTool'),
    'ask_helpers': i18n.t('toolNames.askHelpers'),
    'send_agent_message': i18n.t('toolNames.sendAgentMessage'),
    'spawn_session': i18n.t('toolNames.spawnSession'),
    'switch_mode': i18n.t('toolNames.switchMode'),
    'new_task': i18n.t('toolNames.newTask'),
    'new_parallel_tasks': i18n.t('toolNames.newParallelTasks'),
    'batch_start_workers': i18n.t('toolNames.startBatchWorkers'),
    'message_task': i18n.t('toolNames.messageTask'),
    'attempt_completion': i18n.t('toolNames.attemptCompletion'),
    'source_list_resources': i18n.t('toolNames.listSourceResources'),
    'source_read_resource': i18n.t('toolNames.readSourceResource'),
    'source_list_prompts': i18n.t('toolNames.listSourcePrompts'),
    'source_get_prompt': i18n.t('toolNames.getSourcePrompt'),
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
