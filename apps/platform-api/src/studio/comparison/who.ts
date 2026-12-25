/**
 * Which versions made a change (STU-7). A comparison of version 3 with version 9 says what is different between the two, and a person asks
 * who did it. For a file that one version changed the answer is that version. For a file that several versions changed, each of these steps
 * is compared by itself, and the versions that touched the same thing are named, the one nearest to the newer side first.
 */
import { describeChanges, type Change, type Thing } from '@nexgile/agent-spec/changes'
import { readPackage } from '@nexgile/agent-spec/files'
import { filePath } from '@nexgile/agent-spec/schema'
import { STUDIO_COMPARISON_LIMITS } from '@nexgile/platform-client'

/** What a file was in the versions of the comparison. */
export interface FileHistory {
  path: string
  /** The content on the older side; null: the file was not there. */
  start: string | null
  /** Each version that changed it, the oldest first, with its content from then on. */
  steps: Array<{ version: number; content: string | null }>
  /** False: the texts are too long to look into, and `start` and the contents are null. */
  known: boolean
}

export interface Makers {
  /** Versions, the newest first. When there are too many, those nearest to the side "after". */
  by: number[]
  /** False: one or more of these versions made it, and nobody can say which. */
  sure: boolean
}


const MAKERS = STUDIO_COMPARISON_LIMITS.makers

/** From one readable state of the file to the next one. */
interface Step {
  /** One version, or several when the file could not be read in between. */
  versions: number[]
  /** What changed, seen in the direction of the comparison; null: nobody looked, because the texts are too long. */
  changes: Change[] | null
}

/** The files that have another name on the older side: from the new name to the old one. */
export const oldFiles = (changes: readonly Change[]): Map<string, string> =>
  new Map(changes.flatMap(({ key, kind, inside, file, part, before }) => (kind === 'renamed' && inside.length === 0 && !key.includes('.') ? [[file, filePath(part, before as string)] as const] : [])))

/** `backwards`: the comparison goes from a newer version to an older one, so that the steps are taken back. */
export function whoChanged(changes: readonly Change[], histories: readonly FileHistory[], oldFile: ReadonlyMap<string, string>, backwards: boolean): Map<Change, Makers> {
  const ofPath = new Map(histories.map((history) => [history.path, history]))
  const steps = new Map<string, Step[]>()
  const stepsOf = (file: string): Step[] => {
    const known = steps.get(file)
    if (known) return known
    // a file with a new name has a past under each of the two names
    const found = stepsIn([file, oldFile.get(file)].flatMap((path) => ofPath.get(path ?? '') ?? []), backwards)
    steps.set(file, found)
    return found
  }
  return new Map(changes.map((change) => [change, makersOf(change, changes, stepsOf(change.file))]))
}

const encoder = new TextEncoder()
const packageOf = (texts: ReadonlyMap<string, string>) => readPackage(new Map([...texts].map(([path, text]) => [path, encoder.encode(text)]))).package

/** What each version did, the one nearest to the side "after" first. */
function stepsIn(histories: readonly FileHistory[], backwards: boolean): Step[] {
  const all = [...new Set(histories.flatMap(({ steps }) => steps.map(({ version }) => version)))].sort((a, b) => a - b)
  const inOrder = (steps: Step[]) => (backwards ? steps : steps.reverse())
  if (all.length === 1 || !histories.every(({ known }) => known)) return inOrder(all.map((version) => ({ versions: [version], changes: null })))
  const found: Step[] = []
  const texts = new Map(histories.flatMap(({ path, start }) => (start === null ? [] : [[path, start] as const])))
  let before = packageOf(texts)
  let versions: number[] = []
  for (const version of all) {
    versions = [version, ...versions]
    for (const { path, steps } of histories) {
      const step = steps.find((step) => step.version === version)
      if (step?.content === null) texts.delete(path)
      else if (step) texts.set(path, step.content)
    }
    const after = packageOf(texts)
    if (after.broken.size > 0) continue
    found.push({ versions, changes: (backwards ? describeChanges(after, before) : describeChanges(before, after)).changes })
    versions = []
    before = after
  }
  return inOrder(found)
}

function makersOf(change: Change, all: readonly Change[], steps: readonly Step[]): Makers {
  const versionsOf = (some: readonly Step[]) => [...new Set(some.flatMap(({ versions }) => versions))]
  const newest = (some: readonly Step[]) => versionsOf(some).slice(0, MAKERS).sort((a, b) => b - a)
  if (versionsOf(steps).length <= 1) return { by: versionsOf(steps), sure: true }
  // The whole file is gone, and one version did that. Or it is new, and every version that wrote it had a part in it
  if (change.inside.length === 0 && comesOrGoes(change) && isThing(change)) return { by: newest(change.kind === 'removed' ? steps.slice(0, 1) : steps), sure: true }

  const older = new Map<string, string>()
  const made: Step[] = []
  const alone = all.filter((other) => other.file === change.file && other.key === change.key && placeOf(other, older) === placeOf(change, older)).length === 1
  for (const step of steps) {
    if (step.changes === null) {
      made.push(step)
      continue
    }
    const place = placeOf(change, older)
    const same = step.changes.filter((other) => related(other.key, change.key) && placeOf(other, new Map()) === place)
    // two values of one list have the same key and the same place, so the value has to say which one it is
    if ((alone && same.length === 1) || same.some((other) => sameValue(other, change)) || step.changes.some((other) => holds(other, place) || isIn(other, change, place))) made.push(step)
    // before this step the thing had its older name
    for (const { kind, inside, before } of step.changes) {
      const last = inside.at(-1)
      if (kind !== 'renamed' || last?.id === undefined) continue
      for (const [name, id] of older) if (name.startsWith(`${last.what}:`) && id === last.id) older.set(name, before as string)
      if (!older.has(nameOf(last))) older.set(nameOf(last), before as string)
    }
  }
  if (made.length === 0) return { by: newest(steps), sure: false }
  return { by: newest(made), sure: made.every(({ versions, changes }) => versions.length === 1 && changes !== null) }
}

/** A note about a thing itself, and not about a field of it: `agent` and `step`, but not `step.deadline`. */
const isThing = ({ key }: Change) => !key.includes('.') || key === 'data.field'
const comesOrGoes = ({ kind }: Change) => kind === 'added' || kind === 'removed'
const nameOf = ({ what, id }: Thing) => `${what}:${id ?? ''}`
const placeOf = ({ inside }: Pick<Change, 'inside'>, older: ReadonlyMap<string, string>): string => inside.map((thing) => `${thing.what}:${older.get(nameOf(thing)) ?? thing.id ?? thing.title ?? ''}`).join('/')
/** `action.limit` and `action.limit.kind` speak of the same thing. */
const related = (a: string, b: string) => a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`)
const text = (value: unknown) => JSON.stringify(value) ?? ''
const sameValue = (a: Change, b: Change) => (a.before !== undefined && text(a.before) === text(b.before)) || (a.after !== undefined && text(a.after) === text(b.after))
/** This step made or deleted the thing in which the change is, or the whole file. */
const holds = (step: Change, place: string) => comesOrGoes(step) && isThing(step) && (step.inside.length === 0 || within(place, placeOf(step, new Map())))
/** The change is a thing that is new, and this step changed something in it. */
const isIn = (step: Change, change: Change, place: string) => change.kind === 'added' && isThing(change) && within(placeOf(step, new Map()), place)
const within = (place: string, outer: string) => `${place}/`.startsWith(`${outer}/`)
