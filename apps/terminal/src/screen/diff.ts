/** What an edit changed, line by line with the numbers of the file, a little of what stands around it, and the signs − and + besides the colours. */
import { structuredPatch } from 'diff'
import type { PermissionFileChange } from '@nexgile/core/types'
import { clean, hardWrap, type Line } from './text'

const AROUND = 1

export interface ChangedPart {
  before: string
  after: string
  /** The line of the file where `after` begins now, from 1; null when it is not known */
  startsAt: number | null
}

interface Row {
  kind: 'same' | 'added' | 'removed' | 'gap'
  text: string
  number: number | null
}

/** The parts of a file that a step replaced or wrote, with their places when the file still has them. */
export function partsOf(input: Record<string, unknown> | undefined, content: string | null): ChangedPart[] {
  if (!input) return []
  const text = (value: unknown) => (typeof value === 'string' ? value : null)
  /** With the rest of the first and the last line, which an edit seldom names: a person reads whole lines. */
  const part = (before: string, after: string): ChangedPart => {
    const at = content !== null && after ? content.indexOf(after) : -1
    if (at < 0) return { before, after, startsAt: null }
    const file = content!
    const front = file.slice(file.lastIndexOf('\n', at - 1) + 1, at)
    const end = at + after.length
    const rest = after.endsWith('\n') ? '' : file.slice(end, file.indexOf('\n', end) < 0 ? undefined : file.indexOf('\n', end))
    return { before: before || front || rest ? front + before + rest : '', after: front + after + rest, startsAt: file.slice(0, at).split('\n').length }
  }
  if (Array.isArray(input.edits) && input.edits.length) {
    return (input.edits as Array<Record<string, unknown>>).map((edit) => ({ before: text(edit.oldText ?? edit.old_string) ?? '', after: text(edit.newText ?? edit.new_string) ?? '' }))
      .map((edit) => part(edit.before, edit.after))
  }
  if (text(input.new_string) !== null) return [part(text(input.old_string) ?? '', text(input.new_string)!)]
  if (text(input.content) !== null) return [{ before: '', after: text(input.content)!, startsAt: 1 }]
  return []
}

function rowsOf(part: ChangedPart): Row[] {
  const endLine = (text: string) => (text === '' || text.endsWith('\n') ? text : `${text}\n`)
  const patch = structuredPatch('a', 'b', endLine(clean(part.before)), endLine(clean(part.after)), '', '', { context: AROUND, timeout: 500 })
  // A change too large to compare in time: all of the old, all of the new
  if (!patch) {
    return [
      ...part.before.split('\n').map((text, i): Row => ({ kind: 'removed', text: clean(text), number: part.startsAt === null ? null : part.startsAt + i })),
      ...part.after.split('\n').map((text, i): Row => ({ kind: 'added', text: clean(text), number: part.startsAt === null ? null : part.startsAt + i })),
    ]
  }
  const rows: Row[] = []
  patch.hunks.forEach((hunk, n) => {
    if (n > 0) rows.push({ kind: 'gap', text: '', number: null })
    let [before, after] = [hunk.oldStart, hunk.newStart]
    for (const line of hunk.lines) {
      const at = (number: number) => (part.startsAt === null ? null : part.startsAt + number - 1)
      const text = line.slice(1)
      if (line[0] === '-') rows.push({ kind: 'removed', text, number: at(before++) })
      else if (line[0] === '+') rows.push({ kind: 'added', text, number: at(after++) })
      else if (line[0] === ' ') { rows.push({ kind: 'same', text, number: at(after++) }); before++ }
    }
  })
  return rows
}

function draw(rows: Row[], cells: number, most: number): Line[] {
  const digits = Math.max(0, ...rows.map((row) => (row.number === null ? 0 : String(row.number).length)))
  const front = digits ? digits + 1 : 0
  const out: Line[] = []
  let shown = 0
  for (const row of rows) {
    if (out.length >= most) break
    shown++
    if (row.kind === 'gap') { out.push([{ text: '⋮', style: { tone: 'quiet' } }]); continue }
    const sign = row.kind === 'added' ? '+' : row.kind === 'removed' ? '-' : ' '
    const style = row.kind === 'added' ? { tone: 'good' as const } : row.kind === 'removed' ? { tone: 'bad' as const } : { tone: 'quiet' as const }
    hardWrap(row.text, Math.max(8, cells - front - 2), style).forEach((line, i) => {
      out.push([{ text: `${(i === 0 && row.number !== null ? String(row.number) : '').padStart(digits)}${front ? ' ' : ''}${i === 0 ? sign : ' '} `, style }, ...line])
    })
  }
  const left = rows.length - shown
  if (left > 0) out.push([{ text: `… ${left.toLocaleString('en')} more ${left === 1 ? 'line' : 'lines'}`, style: { tone: 'quiet' } }])
  return out
}

export function changedLines(parts: ChangedPart[], cells: number, most: number): Line[] {
  const rows = parts.flatMap((part, i) => [...(i > 0 ? [{ kind: 'gap' as const, text: '', number: null }] : []), ...rowsOf(part)])
  return draw(rows, cells, most)
}

/** One edit in the whole lines that it changes: the engine names only the words that go and come. Null where the place is not sure. */
function inItsPlace({ lines, more }: PermissionFileChange, content: string | null): ChangedPart | null {
  if (!content || more || lines.some((line) => line.kind === 'gap')) return null
  const side = (left: 'added' | 'removed') => lines.filter((line) => line.kind !== left).map((line) => line.text).join('\n')
  const before = side('added')
  const at = before ? content.indexOf(before) : -1
  if (at < 0 || content.includes(before, at + 1)) return null
  const front = content.slice(content.lastIndexOf('\n', at - 1) + 1, at)
  const end = at + before.length
  const rest = content.slice(end, content.indexOf('\n', end) < 0 ? undefined : content.indexOf('\n', end))
  return { before: front + before + rest, after: front + side('removed') + rest, startsAt: content.slice(0, at).split('\n').length }
}

/** The change that waits for an approval, as the engine worked it out. `content` is the file as it is now. */
export function askedChange(change: PermissionFileChange, cells: number, most: number, content: string | null = null): Line[] {
  const part = inItsPlace(change, content)
  const lines = draw(part ? rowsOf(part) : change.lines.map((line) => ({ ...line, text: clean(line.text), number: null })), cells, most)
  if (change.more) lines.push([{ text: `… ${change.more.toLocaleString('en')} more ${change.more === 1 ? 'line' : 'lines'}`, style: { tone: 'quiet' } }])
  return lines
}
