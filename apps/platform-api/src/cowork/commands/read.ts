/**
 * DOR-9: what a comment of a pull request asks of us, the same for every code host.
 *
 * Only the first line that has words counts, and it has to begin with `/nexgile`, in whatever letters. So nothing that somebody quotes (`> /nexgile …`),
 * shows as code (a fence, or four spaces before it), or says further down is a command. `review`, `drift`, `stop` and `help` are commands of their own when
 * they stand alone; with more words after them they begin a task: `/nexgile stop using floats here`. What stands below the first line belongs to the task.
 */
export const COMMAND_KINDS = ['task', 'review', 'drift', 'stop', 'help'] as const
export type CommandKind = (typeof COMMAND_KINDS)[number]
export type Command = { kind: 'task'; task: string } | { kind: Exclude<CommandKind, 'task'> }

/** CommonMark: a line with four spaces or a tab before it is code. */
const FIRST = /^ {0,3}\/nexgile(?!\S)[^\S\n]*(.*)$/i
const ALONE = /^(review|drift|stop|help)[.!?…]*$/i
/** What an editor leaves at the beginning of a text, and people do not see. */
const UNSEEN = /^\uFEFF/

/** The first line that has words, as it stands there, and what is below it. */
function firstLine(body: string): { first: string; below: string } | null {
  const lines = body.replace(UNSEEN, '').replace(/\r\n?/g, '\n').split('\n')
  const at = lines.findIndex((line) => line.trim() !== '')
  return at < 0 ? null : { first: lines[at]!, below: lines.slice(at + 1).join('\n') }
}

/** Null: the comment asks nothing of us. */
export function commandIn(body: unknown): Command | null {
  if (typeof body !== 'string') return null
  const read = firstLine(body)
  const words = read && FIRST.exec(read.first)?.[1]?.trim()
  if (read === null || words === undefined || words === null) return null
  const alone = ALONE.exec(words)?.[1]?.toLowerCase()
  if (alone) return { kind: alone as Exclude<CommandKind, 'task'> }
  const task = `${words}\n${read.below}`.trim()
  return task === '' ? { kind: 'help' } : { kind: 'task', task }
}
