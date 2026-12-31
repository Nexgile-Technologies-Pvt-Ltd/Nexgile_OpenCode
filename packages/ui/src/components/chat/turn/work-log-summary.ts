/**
 * Text for the work log, as Claude Code words it:
 *
 * - the collapsed row says what the steps did, in the past tense, with the lines they changed:
 *   "Read 2 files, edited math.js, ran a command +27 −2". It used to say "4 steps · " and the
 *   FIRST step's intent, so a turn that was writing a file (or waiting to) still read "Check
 *   current contents".
 * - the live line says what the agent is doing now: "Reading math.js", "Editing math.test.js",
 *   or a command's own description.
 *
 * The error count is a separate chip on the row (`countFailedActivities`).
 */
import i18n from 'i18next'
import { normalizePath } from '@nexgile/core/utils'
import { isParentTaskTool } from '@nexgile/shared/utils/toolNames'
import { fileNameOfPath } from '../../../lib/file-name'
import type { ActivityItem } from '../TurnCard'
import { stepWasStopped } from '../turn-utils'
import { activityDiffStats, activityToolName, computeEditWriteDiffStats } from './tool-display'

/** Activities that failed — shown as a "N failed" chip on the collapsed row. A step that was cut off is not among them. */
export function countFailedActivities(activities: ActivityItem[]): number {
  let failed = 0
  for (const activity of activities) {
    if (activity.status === 'error' && !stepWasStopped(activity)) failed++
  }
  return failed
}

/** What kind of step a tool call is, for the summary and the live line */
export type StepKind = 'read' | 'edit' | 'write' | 'changed' | 'command' | 'search' | 'list' | 'webSearch' | 'fetch' | 'subtask' | 'todo' | 'other'

const KIND_BY_TOOL: Record<string, StepKind> = {
  read: 'read', notebookread: 'read',
  edit: 'edit', multiedit: 'edit', notebookedit: 'edit',
  write: 'write',
  // In a chat that somebody reads without what was written (SHW-4): a change that has nothing to open
  left_out_write: 'changed',
  bash: 'command', powershell: 'command',
  grep: 'search', glob: 'search', find: 'search',
  ls: 'list',
  websearch: 'webSearch', web_search: 'webSearch',
  webfetch: 'fetch', web_fetch: 'fetch',
  new_task: 'subtask', new_parallel_tasks: 'subtask',
  todowrite: 'todo', update_todo_list: 'todo',
}

/** The kind of a tool call by its name (any case: the Pi backend's tools are lowercase) */
export function stepKind(toolName: string | undefined): StepKind {
  if (!toolName) return 'other'
  if (isParentTaskTool(toolName)) return 'subtask'
  return KIND_BY_TOOL[toolName.toLowerCase()] ?? 'other'
}

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined

/** The file a read / edit / write works on (its full path, to tell files apart) */
export function filePathOf(activity: Pick<ActivityItem, 'toolInput'>): string | undefined {
  const input = activity.toolInput
  if (!input) return undefined
  const path = text(input.file_path) ?? text(input.notebook_path) ?? text(input.path)
  if (path) return path
  const first = Array.isArray(input.changes) ? (input.changes[0] as { path?: unknown } | undefined) : undefined
  return text(first?.path)
}

/** A long value cut to fit one line, never in the middle of an emoji (that half would show as "�") */
function short(value: string, max = 60): string {
  const line = value.replace(/\s+/g, ' ')
  return line.length > max ? `${line.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '')}…` : line
}

/** The host of a URL, or the URL itself */
function hostOf(url: string): string {
  try {
    return new URL(url).host || url
  } catch {
    return url
  }
}

/** What a step works on, as shown in the summary and the live line (a file name, pattern, …) */
export function stepTarget(activity: ActivityItem): string | undefined {
  const input = activity.toolInput ?? {}
  switch (stepKind(activity.toolName)) {
    case 'read':
    case 'edit':
    case 'write':
    case 'changed': {
      const path = filePathOf(activity)
      return path ? fileNameOfPath(path) : undefined
    }
    case 'list': {
      const path = text(input.path)
      return path ? fileNameOfPath(path) : undefined
    }
    case 'search': {
      const pattern = text(input.pattern) ?? text(input.query)
      return pattern ? short(pattern, 40) : undefined
    }
    case 'webSearch': {
      const query = text(input.query)
      return query ? short(query, 50) : undefined
    }
    case 'fetch': {
      const url = text(input.url)
      return url ? hostOf(url) : undefined
    }
    case 'command':
      return text(input.description) ?? (text(input.command) ? short(text(input.command)!) : undefined)
    case 'subtask':
      return text(input.description) ?? text(input.title)
    default:
      return undefined
  }
}

/** The collapsed row of a run of steps: what they did, and the lines they added and removed */
export interface WorkLogSummary {
  text: string
  additions: number
  deletions: number
  /** Steps cut off by a Stop or a crash — shown as a "N stopped" chip */
  stopped?: number
}

/** Sentence case: the first letter in upper case (no change where a script has none) */
function sentenceCase(value: string): string {
  return value ? value.charAt(0).toLocaleUpperCase() + value.slice(1) : value
}

type FileStepState = 'done' | 'waits' | 'failed'

/** Whether a step was done: a write that waits for approval, or that was refused, has written nothing. */
function fileStepState(step: ActivityItem): FileStepState {
  if (step.status === 'error' || step.error) return 'failed'
  return step.status === 'running' || step.status === 'pending' ? 'waits' : 'done'
}

/** "couldn't write math.js", "couldn't write 2 files" */
function notDone(kind: 'read' | 'edit' | 'write', files: number, target: string | undefined): string {
  const one = files === 1 && target
  switch (kind) {
    case 'read': return one ? i18n.t('turnCard.summary.notReadFile', { file: target }) : i18n.t('turnCard.summary.notReadFiles', { count: files })
    case 'edit': return one ? i18n.t('turnCard.summary.notEditedFile', { file: target }) : i18n.t('turnCard.summary.notEditedFiles', { count: files })
    case 'write': return one ? i18n.t('turnCard.summary.notWrittenFile', { file: target }) : i18n.t('turnCard.summary.notWrittenFiles', { count: files })
  }
}

const lowerFirst = (value: string): string => value.charAt(0).toLocaleLowerCase() + value.slice(1)

/**
 * The steps of a turn in words, kinds in the order they first ran: "Read 2 files, edited
 * math.js, ran a command". One file is named; a lone command is its own description. Only the
 * turn's own steps count (a sub-task's steps nest under it).
 */
export function summarizeWorkLog(activities: ActivityItem[]): WorkLogSummary {
  const steps = activities.filter(a => a.type === 'tool' && !a.parentId)
  let additions = 0
  let deletions = 0
  const groups = new Map<StepKind, { calls: number; targets: Set<string>; first: ActivityItem; state: FileStepState }>()
  for (const step of steps) {
    const kind = stepKind(step.toolName)
    const onFile = kind === 'read' || kind === 'edit' || kind === 'write'
    // A command that failed did run; a file that failed was not read or written
    const own = fileStepState(step)
    const state = own === 'failed' && !onFile ? 'done' : own
    const found = groups.get(kind)
    // A file nobody read or wrote, or a command that waits for approval, is not counted beside those that were done:
    // the "N failed" chip and the approval name it
    if (found && found.state === 'done' && state !== 'done') continue
    const group = found && !(found.state !== 'done' && state === 'done') ? found : { calls: 0, targets: new Set<string>(), first: step, state }
    group.calls++
    const key = onFile || kind === 'changed' ? filePathOf(step) : stepTarget(step)
    if (key) group.targets.add(key)
    groups.set(kind, group)
    if ((kind === 'edit' || kind === 'write') && state !== 'failed') {
      const stats = activityDiffStats(step)
      if (stats) {
        additions += stats.additions
        deletions += stats.deletions
      }
    }
  }

  const stopped = activities.filter(stepWasStopped).length
  const counts = { additions, deletions, ...(stopped > 0 ? { stopped } : {}) }
  if (groups.size === 0) {
    return { text: i18n.t('turnCard.stepCount', { count: activities.length }), ...counts }
  }

  const parts: string[] = []
  // The value the first part names (a file, a pattern…): where a language puts it first
  // ("math.js gelesen"), sentence case must not turn it into "Math.js"
  let firstValue: string | undefined
  for (const [kind, group] of groups) {
    const target = stepTarget(group.first)
    if (parts.length === 0) firstValue = target
    // Files count once however often they were touched; other steps count each call
    const files = group.targets.size || group.calls
    if (group.state === 'waits') {
      parts.push(lowerFirst(describeActivityNow(group.first)))
      continue
    }
    if (group.state === 'failed' && (kind === 'read' || kind === 'edit' || kind === 'write')) {
      parts.push(notDone(kind, files, target))
      continue
    }
    switch (kind) {
      case 'read':
        parts.push(files === 1 && target ? i18n.t('turnCard.summary.readFile', { file: target }) : i18n.t('turnCard.summary.readFiles', { count: files }))
        break
      case 'edit':
        parts.push(files === 1 && target ? i18n.t('turnCard.summary.editedFile', { file: target }) : i18n.t('turnCard.summary.editedFiles', { count: files }))
        break
      case 'write':
        parts.push(files === 1 && target ? i18n.t('turnCard.summary.wroteFile', { file: target }) : i18n.t('turnCard.summary.wroteFiles', { count: files }))
        break
      case 'changed':
        parts.push(files === 1 && target ? i18n.t('turnCard.summary.changedFile', { file: target }) : i18n.t('turnCard.summary.changedFiles', { count: files }))
        break
      case 'command':
        // The turn's only step: its description says it best ("Run the tests")
        if (steps.length === 1 && text(group.first.toolInput?.description)) parts.push(sentenceCase(text(group.first.toolInput?.description)!))
        else parts.push(group.calls === 1 ? i18n.t('turnCard.summary.ranCommand') : i18n.t('turnCard.summary.ranCommands', { count: group.calls }))
        break
      case 'search':
        parts.push(group.calls === 1 && target ? i18n.t('turnCard.summary.searchedFor', { pattern: target }) : i18n.t('turnCard.summary.searches', { count: group.calls }))
        break
      case 'list':
        parts.push(group.calls === 1 && target ? i18n.t('turnCard.summary.listedFolder', { folder: target }) : i18n.t('turnCard.summary.listedFolders', { count: group.calls }))
        break
      case 'webSearch':
        parts.push(group.calls === 1 && target ? i18n.t('turnCard.summary.searchedWebFor', { query: target }) : i18n.t('turnCard.summary.webSearches', { count: group.calls }))
        break
      case 'fetch':
        parts.push(group.calls === 1 && target ? i18n.t('turnCard.summary.fetchedPage', { page: target }) : i18n.t('turnCard.summary.fetchedPages', { count: group.calls }))
        break
      case 'subtask':
        parts.push(group.calls === 1 ? i18n.t('turnCard.summary.ranSubtask') : i18n.t('turnCard.summary.ranSubtasks', { count: group.calls }))
        break
      case 'todo':
        parts.push(i18n.t('turnCard.summary.updatedTodos'))
        break
      default: {
        const name = activityToolName(group.first)
        parts.push(group.calls === 1 && name ? i18n.t('turnCard.summary.usedTool', { tool: name }) : i18n.t('turnCard.summary.usedTools', { count: group.calls }))
      }
    }
  }
  const joined = parts.join(i18n.t('turnCard.summary.separator'))
  const leadsWithValue = !!firstValue && joined.startsWith(firstValue)
  return { text: leadsWithValue ? joined : sentenceCase(joined), ...counts }
}

/**
 * What a running step is doing, for the live line: "Reading math.js", "Editing math.test.js",
 * a command's own description ("Run the tests"). Falls back to the step's intent.
 */
export function describeActivityNow(activity: ActivityItem): string {
  const target = stepTarget(activity)
  const kind = stepKind(activity.toolName)
  if (target) {
    switch (kind) {
      case 'read': return i18n.t('turnCard.now.reading', { file: target })
      case 'edit': return i18n.t('turnCard.now.editing', { file: target })
      case 'write': return i18n.t('turnCard.now.writing', { file: target })
      case 'command':
        return text(activity.toolInput?.description) ? sentenceCase(target) : i18n.t('turnCard.now.running', { command: target })
      case 'search': return i18n.t('turnCard.now.searching', { pattern: target })
      case 'list': return i18n.t('turnCard.now.listing', { folder: target })
      case 'webSearch': return i18n.t('turnCard.now.searchingWeb', { query: target })
      case 'fetch': return i18n.t('turnCard.now.fetching', { page: target })
      case 'subtask': return sentenceCase(target)
    }
  }
  if (kind === 'todo') return i18n.t('turnCard.now.todo')
  if (activity.intent) return sentenceCase(activity.intent)
  if (kind === 'subtask') return i18n.t('turnCard.now.subtask')
  const name = activityToolName(activity)
  return name ? i18n.t('turnCard.now.using', { tool: name }) : i18n.t('turnCard.now.working')
}

/** A file a turn changed, for the changes card under its answer */
export interface TurnFileChange {
  /** The path the tool was given */
  path: string
  name: string
  additions: number
  deletions: number
  /** Only edited (never written whole): the card says "Edited" when every file was */
  edited: boolean
}

/** A step's edits as text replacements (Pi's `edits[]`, else `old_string` / `new_string`), or null */
function textReplacements(input: Record<string, unknown> | undefined): Array<{ from: string; to: string; all: boolean }> | null {
  if (!input) return null
  if (Array.isArray(input.edits) && input.edits.length > 0) {
    const pairs = (input.edits as Array<{ oldText?: unknown; newText?: unknown }>).map(edit =>
      typeof edit?.oldText === 'string' && typeof edit.newText === 'string' ? { from: edit.oldText, to: edit.newText, all: false } : null)
    return pairs.every(pair => pair !== null) ? pairs as Array<{ from: string; to: string; all: boolean }> : null
  }
  if (typeof input.old_string === 'string' && typeof input.new_string === 'string') {
    return [{ from: input.old_string, to: input.new_string, all: input.replace_all === true }]
  }
  return null
}

/** `content` after a step's edits, or null when one of them does not match it exactly (also ART-05's previews) */
export function replayEdit(content: string, input: Record<string, unknown> | undefined): string | null {
  const pairs = textReplacements(input)
  if (!pairs) return null
  let next = content
  for (const { from, to, all } of pairs) {
    if (!from || !next.includes(from)) return null
    next = all ? next.split(from).join(to) : next.replace(from, () => to)
  }
  return next
}

/**
 * The files a turn changed with the lines added and removed in each, largest change first, as
 * Claude Code's "Edited 2 files" card lists them. Failed edits changed nothing and are left out, and
 * so are those that still wait: in Supervised mode for the review of an earlier one.
 * A file the turn created (written first, with no count measured against an earlier version) is
 * counted as it ended up: UI Designer's preview, written and then fixed twice, read "+705 −9" for
 * a new file of 693 lines. Its edits are replayed on the written text; when one does not match
 * exactly, the steps' counts are added up instead.
 */
export function turnFileChanges(activities: ActivityItem[]): TurnFileChange[] {
  const byPath = new Map<string, TurnFileChange>()
  /** The text of each file the turn created, as its steps left it (null: could not follow) */
  const created = new Map<string, string | null>()
  for (const activity of activities) {
    if (activity.type !== 'tool' || activity.status === 'error' || activity.error) continue
    if (activity.status === 'running' || activity.status === 'pending') continue
    const kind = stepKind(activity.toolName)
    if (kind !== 'edit' && kind !== 'write') continue
    const path = filePathOf(activity)
    if (!path) continue
    const key = normalizePath(path)
    const content = typeof activity.toolInput?.content === 'string' ? activity.toolInput.content : null
    if (!byPath.has(key)) {
      // The turn's first step on the file: a Write with nothing measured against an earlier version
      if (kind === 'write' && !activity.diffStats && content !== null) created.set(key, content)
    } else if (created.has(key)) {
      // A created file written again is that text; an edit changes the text the turn left
      const current = created.get(key) ?? null
      created.set(key, kind === 'write' ? content : current === null ? null : replayEdit(current, activity.toolInput))
    }
    const entry = byPath.get(key) ?? { path, name: fileNameOfPath(path), additions: 0, deletions: 0, edited: true }
    const stats = activityDiffStats(activity)
    entry.additions += stats?.additions ?? 0
    entry.deletions += stats?.deletions ?? 0
    if (kind === 'write') entry.edited = false
    byPath.set(key, entry)
  }
  for (const [key, content] of created) {
    const entry = byPath.get(key)
    if (!entry || content == null) continue
    entry.additions = computeEditWriteDiffStats('Write', { content })?.additions ?? 0
    entry.deletions = 0
  }
  return [...byPath.values()].sort((a, b) => (b.additions + b.deletions) - (a.additions + a.deletions))
}

/** One step's words for its row, with the part it works on (a file, a pattern…) to emphasize */
export interface StepLabel {
  text: string
  /** Where `target` sits in `text` is found by search: it is the value the words name */
  target?: string
}

/**
 * One step in words for its row in the expanded work log, as Claude Code lists them: "Read
 * math.js", "Edited math.js", a command's own description; present tense while it runs
 * ("Reading math.js"). The row used to repeat a step up to four times (tool name, file, intent,
 * input).
 */
export function describeStep(activity: ActivityItem): StepLabel {
  if (activity.status === 'running') {
    const now = describeActivityNow(activity)
    const target = stepTarget(activity)
    return { text: now, ...(target && now.includes(target) && !text(activity.toolInput?.description) ? { target } : {}) }
  }
  const kind = stepKind(activity.toolName)
  const target = stepTarget(activity)
  const description = text(activity.toolInput?.description)
  let words: string | undefined
  let named = target
  if (target && (kind === 'read' || kind === 'edit' || kind === 'write') && fileStepState(activity) === 'failed') {
    words = notDone(kind, 1, target)
  } else if (target) {
    switch (kind) {
      case 'read': words = i18n.t('turnCard.summary.readFile', { file: target }); break
      case 'edit': words = i18n.t('turnCard.summary.editedFile', { file: target }); break
      case 'write': words = i18n.t('turnCard.summary.wroteFile', { file: target }); break
      case 'command':
        if (description) { words = description; named = undefined }
        else words = i18n.t('turnCard.summary.ranCommandNamed', { command: target })
        break
      case 'search': words = i18n.t('turnCard.summary.searchedFor', { pattern: target }); break
      case 'list': words = i18n.t('turnCard.summary.listedFolder', { folder: target }); break
      case 'webSearch': words = i18n.t('turnCard.summary.searchedWebFor', { query: target }); break
      case 'fetch': words = i18n.t('turnCard.summary.fetchedPage', { page: target }); break
      case 'subtask': words = target; named = undefined; break
    }
  }
  if (!words) {
    named = undefined
    if (kind === 'todo') words = i18n.t('turnCard.summary.updatedTodos')
    else if (kind === 'command') words = i18n.t('turnCard.summary.ranCommand')
    else if (kind === 'subtask') words = i18n.t('turnCard.summary.ranSubtask')
    else if (activity.intent) words = activity.intent
    else {
      const name = activityToolName(activity)
      words = name ? i18n.t('turnCard.summary.usedTool', { tool: name }) : i18n.t('turnCard.now.working')
    }
  }
  // Sentence case, unless the words start with the value they name ("math.js gelesen")
  const leadsWithValue = !!named && words.startsWith(named)
  return { text: leadsWithValue ? words : sentenceCase(words), ...(named ? { target: named } : {}) }
}

/**
 * The step the live line describes, in a turn that is still going: the latest one running. With
 * none running the agent is thinking, and the line says "Thinking…" (with its twinkling star), as
 * Claude Code's does. It used to keep the latest finished step ("Reading config.json") up instead,
 * which read wrong once the work log stopped showing a "Thinking…" row of its own.
 */
export function currentActivity(activities: ActivityItem[]): ActivityItem | undefined {
  let running: ActivityItem | undefined
  for (const activity of activities) {
    if (activity.type !== 'tool') continue
    if (activity.status === 'running' && (!running || activity.timestamp >= running.timestamp)) running = activity
  }
  return running
}
