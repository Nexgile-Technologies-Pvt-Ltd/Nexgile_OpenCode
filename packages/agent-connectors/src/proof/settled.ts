/** Whether something in which a real system was not as our copy is settled by now: the copy or the description says the same, or `./known.ts` says why it may stay. */
import { durationMs } from '@nexgile/agent-spec/schema'
import type { AppDescription } from '../schema/index.ts'
import { type Copy, isKnown } from './copy.ts'
import type { Difference } from './results.ts'
import type { Shape } from './shape.ts'

export function isSettled({ app, copy }: { app: Pick<AppDescription, 'id' | 'actions' | 'starts'>; copy: Copy }, name: string, difference: Difference): boolean {
  if (isKnown(app.id, name, difference)) return true
  const { what, line, at, ours, theirs } = difference
  // `403` of "not_allowed, 403" says nothing more: the code is ours
  const code = theirs.split(',', 1)[0]!
  switch (what) {
    case 'missing':
    case 'kind':
    case 'empty': {
      const places = line === null || at === null ? [] : copy.statusesOf(line).filter((status) => status < 300).flatMap((status) => placesIn(copy.shapeOf(line, status), at))
      return places.length > 0 && places.some(({ shape, isAlways }) => (what === 'missing' ? !isAlways : shape.kinds.some((kind) => kind === (what === 'empty' ? 'empty' : theirs))))
    }
    case 'status': return line !== null && copy.statusesOf(line).includes(Number(theirs))
    case 'refusal': return copy.endsOf(name).includes(code)
    case 'taken': return !copy.endsOf(name).includes(ours)
    case 'late': return lateOf(app, name) >= secondsIn(theirs)
    default: return false
  }
}

/** The field of a place such as `data.*.due`. A name can have a dot in it. A field that is not there any more stands for one that is not always there. */
function placesIn(shape: Shape | null | undefined, at: string): Array<{ shape: Shape; isAlways: boolean }> {
  if (!shape) return []
  if (at === '') return [{ shape, isAlways: true }]
  if (at === '*' || at.startsWith('*.')) return placesIn(shape.entries, at.slice(2))
  const all = Object.entries(shape.fields ?? {}).filter(([name]) => at === name || at.startsWith(`${name}.`))
  if (all.length === 0) return shape.fields ? [{ shape: { kinds: [] }, isAlways: false }] : []
  return all.flatMap(([name, field]) => (at === name ? [field] : placesIn(field.shape, at.slice(name.length + 1))))
}

/** How late a change may show, as the description says it, in seconds. */
function lateOf({ actions, starts = {} }: Pick<AppDescription, 'actions' | 'starts'>, name: string): number {
  const late = Object.hasOwn(actions, name) ? actions[name]!.look?.late : Object.hasOwn(starts, name) ? starts[name]!.ask.behind : undefined
  return late === undefined ? 0 : durationMs(late)! / 1000
}
const secondsIn = (words: string): number => Number.parseFloat(words)
