/**
 * Which versions made a change (STU-7). A comparison of version 3 with version 9 says what is different between the two, and a person asks
 * who did it. For a file that one version changed the answer is that version. For a file that several versions changed, each of these steps
 * is compared by itself, and the versions that touched the same thing are named, the one nearest to the newer side first.
 */
import { describeChanges, type Change, type Thing } from '@nexgile/agent-spec/changes'
import { bytesOfWords, readPackage } from '@nexgile/agent-spec/files'
import { filePath } from '@nexgile/agent-spec/schema'
import { STUDIO_COMPARISON_LIMITS } from '@nexgile/platform-client/schemas/studio-projects'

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
  changes: Changes | null
}

/** The key and the two values of a change, as they are compared. */
interface Written {
  key: string
  before: string | undefined
  after: string | undefined
}

/** The changes of one step. A table with new prices has thousands, and each change of the comparison asks for those at its own place. */
interface Changes {
  at: ReadonlyMap<string, readonly Written[]>
  /** Where a thing came or went. `WHOLE_FILE`: the file did. */
  made: ReadonlySet<string>
  /** The places of the changes, and every place around them. */
  around: ReadonlySet<string>
  /** The names that things had before this step, by the names that they have after the comparison. */
  older: ReadonlyMap<string, string>
}

/** The files that have another name on the older side: from the new name to the old one. */
export const oldFiles = (changes: readonly Change[]): Map<string, string> =>
  new Map(changes.flatMap(({ key, kind, inside, file, part, before }) => (kind === 'renamed' && inside.length === 0 && !key.includes('.') ? [[file, filePath(part, before as string)] as const] : [])))

/**
 * Who made each of the changes in `shown`, which are some of `changes`. `backwards`: the comparison goes from a newer version to an older
 * one, so that the steps are taken back.
 */
export function whoChanged(changes: readonly Change[], shown: readonly Change[], histories: readonly FileHistory[], oldFile: ReadonlyMap<string, string>, backwards: boolean): Map<Change, Makers> {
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
  const spotOf = (change: Change) => JSON.stringify([change.file, change.key, placeOf(change)])
  const inSpot = new Map<string, number>()
  for (const change of changes) inSpot.set(spotOf(change), (inSpot.get(spotOf(change)) ?? 0) + 1)
  return new Map(shown.map((change) => [change, makersOf(change, inSpot.get(spotOf(change)) === 1, stepsOf(change.file))]))
}

const packageOf = (texts: ReadonlyMap<string, string>) => readPackage(new Map([...texts].map(([path, text]) => [path, bytesOfWords(text)]))).package

/** What each version did, the one nearest to the side "after" first. */
function stepsIn(histories: readonly FileHistory[], backwards: boolean): Step[] {
  const all = [...new Set(histories.flatMap(({ steps }) => steps.map(({ version }) => version)))].sort((a, b) => a - b)
  const inOrder = <T>(steps: T[]): T[] => (backwards ? steps : steps.reverse())
  if (all.length === 1 || !histories.every(({ known }) => known)) return inOrder(all.map((version) => ({ versions: [version], changes: null })))
  const found: { versions: number[]; changes: readonly Change[] }[] = []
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
  let older: ReadonlyMap<string, string> = new Map()
  return inOrder(found).map(({ versions, changes }) => {
    const step = { versions, changes: byPlace(changes, older) }
    older = olderNames(older, changes)
    return step
  })
}

function byPlace(changes: readonly Change[], older: ReadonlyMap<string, string>): Changes {
  const at = new Map<string, Written[]>()
  const [made, around] = [new Set<string>(), new Set<string>()]
  for (const change of changes) {
    const place = placeOf(change)
    const here = at.get(place)
    if (here) here.push(written(change))
    else at.set(place, [written(change)])
    if (isThing(change) && comesOrGoes(change)) made.add(change.inside.length === 0 ? WHOLE_FILE : place)
  }
  for (const place of at.keys()) for (const outer of outside(place)) around.add(outer)
  return { at, made, around, older }
}

/** The names before a step: a thing that it gave another name had this one, and the others have those that they had. */
function olderNames(names: ReadonlyMap<string, string>, changes: readonly Change[]): ReadonlyMap<string, string> {
  const given = new Map<string, string>()
  for (const { kind, inside, before } of changes) if (kind === 'renamed' && inside.at(-1)?.id !== undefined) given.set(nameOf(inside.at(-1)!), before as string)
  if (given.size === 0) return names
  const older = new Map([...names].map(([name, id]) => [name, given.get(`${name.slice(0, name.indexOf(':'))}:${id}`) ?? id]))
  for (const [name, id] of given) if (!older.has(name)) older.set(name, id)
  return older
}

/** `isAlone`: nothing else in the comparison has this key in this place. */
function makersOf(change: Change, isAlone: boolean, steps: readonly Step[]): Makers {
  const versionsOf = (some: readonly Step[]) => [...new Set(some.flatMap(({ versions }) => versions))]
  const newest = (some: readonly Step[]) => versionsOf(some).slice(0, MAKERS).sort((a, b) => b - a)
  if (versionsOf(steps).length <= 1) return { by: versionsOf(steps), sure: true }
  // The whole file is gone, and one version did that. Or it is new, and every version that wrote it had a part in it
  if (change.inside.length === 0 && comesOrGoes(change) && isThing(change)) return { by: newest(change.kind === 'removed' ? steps.slice(0, 1) : steps), sure: true }

  const mine = written(change)
  const made = steps.filter(({ changes }) => {
    if (changes === null) return true
    const place = placeOf(change, changes.older)
    const same = (changes.at.get(place) ?? []).filter((other) => related(other.key, mine.key))
    // two values of one list have the same key and the same place, so the value has to say which one it is
    if ((isAlone && same.length === 1) || same.some((other) => sameValue(other, mine))) return true
    // this step made or deleted the thing in which the change is, or the whole file
    if (changes.made.has(WHOLE_FILE) || outside(place).some((outer) => changes.made.has(outer))) return true
    // the change is a thing that is new, and this step changed something in it
    return change.kind === 'added' && isThing(change) && changes.around.has(place)
  })
  if (made.length === 0) return { by: newest(steps), sure: false }
  return { by: newest(made), sure: made.every(({ versions, changes }) => versions.length === 1 && changes !== null) }
}

/** A note about a thing itself, and not about a field of it: `agent` and `step`, but not `step.deadline`. */
const isThing = ({ key }: Change) => !key.includes('.') || key === 'data.field'
const comesOrGoes = ({ kind }: Change) => kind === 'added' || kind === 'removed'
const nameOf = ({ what, id }: Thing) => `${what}:${id ?? ''}`
const placeOf = ({ inside }: Pick<Change, 'inside'>, older?: ReadonlyMap<string, string>): string => inside.map((thing) => `${thing.what}:${older?.get(nameOf(thing)) ?? thing.id ?? thing.title ?? ''}`).join('/')
/** In place of a place: no thing is called like this. */
const WHOLE_FILE = '/'
/** A place and those around it: `step:a/field:b` and `step:a`. */
const outside = (place: string): string[] => [...`${place}/`.matchAll(/\//g)].map(({ index }) => place.slice(0, index))
/** `action.limit` and `action.limit.kind` speak of the same thing. */
const related = (a: string, b: string) => a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`)
const written = ({ key, before, after }: Change): Written => ({ key, before: JSON.stringify(before), after: JSON.stringify(after) })
const sameValue = (a: Written, b: Written) => (a.before !== undefined && a.before === b.before) || (a.after !== undefined && a.after === b.after)
