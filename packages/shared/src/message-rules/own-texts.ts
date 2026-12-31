/**
 * What Nexgile itself writes to a model (CTL-13): the instructions of its agent and of its modes. The rules for messages are about what people, files and tools
 * bring along, so these lines are not looked at: a rule for names would find "Dev" in the name of a mode, and an agent whose instructions are full of signs works
 * worse without anybody being better protected.
 *
 * Line by line, because the text of a customer (their memory, their project, their own modes) stands between these lines, and because a line that is not known here
 * is looked at like every other one: what is forgotten here costs a sign too many, never a value that gets out. So only a text that stands in our own code may be
 * given to `ours`.
 */
const lines = new Set<string>()
/** The instructions have some hundred lines, a few of them with the path of a workspace in them. */
const MOST_LINES = 20_000

const HAS_WORDS = /[\p{L}\p{N}]/u

/** Remembers the lines of a text of our own, and gives it back. */
export function ours<T extends string | undefined>(text: T): T {
  if (text) for (const line of text.split('\n')) if (lines.size < MOST_LINES && HAS_WORDS.test(line)) lines.add(line.trim())
  return text
}

/** The text in parts that follow each other, each our own or not. Joined with a line break they are the text again. */
export function byOrigin(text: string): Array<{ text: string; isOurs: boolean }> {
  const parts: Array<{ lines: string[]; isOurs: boolean | null }> = []
  for (const line of text.split('\n')) {
    // a line without a word belongs to what stands around it
    const isOurs = HAS_WORDS.test(line) ? lines.has(line.trim()) : null
    const last = parts.at(-1)
    if (!last || (isOurs !== null && last.isOurs !== null && last.isOurs !== isOurs)) parts.push({ lines: [line], isOurs })
    else {
      last.lines.push(line)
      last.isOurs ??= isOurs
    }
  }
  return parts.map((part) => ({ text: part.lines.join('\n'), isOurs: part.isOurs ?? false }))
}

/**
 * The tools that an engine brings along itself, by their names. Their descriptions are the engine's own words. `Agent`, `Task` and `Skill` are left out: they can
 * list what a customer has written.
 */
const OF_AN_ENGINE = new Set([
  // Claude
  'Bash', 'BashOutput', 'CronCreate', 'CronDelete', 'CronList', 'Edit', 'EnterPlanMode', 'EnterWorktree', 'ExitPlanMode', 'ExitWorktree', 'Glob', 'Grep', 'KillShell', 'ListAgents', 'LS', 'Monitor', 'NotebookEdit',
  'PushNotification', 'Read', 'ReportFindings', 'ScheduleWakeup', 'SendMessage', 'TaskCreate', 'TaskGet', 'TaskList', 'TaskOutput', 'TaskStop', 'TaskUpdate', 'TodoWrite', 'ToolSearch', 'WebFetch', 'WebSearch', 'Workflow', 'Write',
  // Pi
  'read', 'bash', 'edit', 'write', 'grep', 'find', 'ls', 'update_todo_list', 'web_search', 'web_fetch', 'tool_search',
])

/** An `mcp__` tool of the app itself, not of a source that somebody connected. */
export const isOwnTool = (tool: string): boolean => /^mcp__(?:session|craft-agents-docs)__/.test(tool)
/** Whether nobody but us or the maker of the engine has written what a tool says about itself. */
export const isToolOfOurs = (tool: string): boolean => isOwnTool(tool) || OF_AN_ENGINE.has(tool)
