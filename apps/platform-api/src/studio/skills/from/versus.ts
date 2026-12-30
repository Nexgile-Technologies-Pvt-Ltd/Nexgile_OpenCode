/**
 * A newer version of a skill beside the one that the library has (BLD-7): `base` as it came from its source last, `mine` with what somebody changed here
 * since, `theirs` as it is there now. What only one of the two changed is joined, by the same rules as two people's changes of a project
 * (`@nexgile/agent-spec/merge`). Where both changed the same place, a person chooses.
 */
import { isNoText } from '@nexgile/agent-spec/files'
import type { StudioOwnChanges } from '@nexgile/platform-client'
import { diffLines } from '@nexgile/shared/artifacts/version-diff'
import { packageReading } from '../../reading/index.ts'

/** The files of a skill by their paths, `SKILL.md` among them, as text or as bytes behind a mark. */
export type SkillFiles = ReadonlyMap<string, string>

export interface FileVersus {
  path: string
  change: 'new' | 'gone' | 'changed'
  added: number
  removed: number
  own: StudioOwnChanges
  before: string | null
  after: string | null
  /** Only with `against`: with the own places, and all else that is new. */
  kept: string | null
}
export interface Versus {
  /** Only what is different, `SKILL.md` first. */
  files: FileVersus[]
  own: StudioOwnChanges
}

const TEXT = 'SKILL.md'

export async function versus(name: string, base: SkillFiles, mine: SkillFiles, theirs: SkillFiles): Promise<Versus> {
  // a skill is joined as the package does it, which knows its files by their whole paths
  const before = `skills/${name}/`
  const whole = (files: SkillFiles) => new Map([...files].map(([path, content]) => [`${before}${path}`, content]))
  const own = (files: SkillFiles) => new Map([...files].map(([path, content]) => [path.slice(before.length), content]))
  const three = [whole(base), whole(theirs), whole(mine)] as const
  const joined = await packageReading().join(...three)
  const against = new Set(joined.kind === 'conflict' ? joined.conflicts.map(({ file }) => file.slice(before.length)) : [])
  const sideOf = async (side: 'theirs' | 'mine'): Promise<SkillFiles> => {
    const one = await packageReading().join(...three, side)
    // too much to join: one side of each file as it is
    return one.kind === 'joined' ? own(one.files) : side === 'theirs' ? theirs : mine
  }
  const [after, kept] = joined.kind === 'joined' ? [own(joined.files), null] : [await sideOf('theirs'), await sideOf('mine')]

  const files: FileVersus[] = []
  for (const path of [...new Set([...mine.keys(), ...after.keys(), ...against])].sort((a, b) => Number(b === TEXT) - Number(a === TEXT) || (a < b ? -1 : 1))) {
    const [here, there] = [mine.get(path) ?? null, after.get(path) ?? null]
    if (here === there && !against.has(path)) continue
    const isText = ![here, there].some((content) => content !== null && isNoText(content))
    const lines = isText ? diffLines(here ?? '', there ?? '') : []
    files.push({
      path, change: here === null ? 'new' : there === null ? 'gone' : 'changed',
      added: lines.filter(({ kind }) => kind === 'added').length, removed: lines.filter(({ kind }) => kind === 'removed').length,
      own: against.has(path) ? 'against' : mine.get(path) === base.get(path) ? 'none' : 'apart',
      before: here, after: there, kept: against.has(path) ? kept!.get(path) ?? null : null,
    })
  }
  const isChanged = mine.size !== base.size || [...mine].some(([path, content]) => base.get(path) !== content)
  return { files, own: against.size > 0 ? 'against' : isChanged ? 'apart' : 'none' }
}

/** The files as they would be. `isOwn`: in this file the own places count. */
export function filesAfter(mine: SkillFiles, { files }: Versus, isOwn: (path: string) => boolean): Map<string, string> {
  const out = new Map(mine)
  for (const { path, own, after, kept } of files) {
    const content = own === 'against' && isOwn(path) ? kept : after
    if (content === null) out.delete(path)
    else out.set(path, content)
  }
  return out
}

/** What of `theirs` is different in the files that stand here, so that the next newer version finds it again. Null: nothing. */
export function upstreamOf(here: SkillFiles, theirs: SkillFiles): Array<{ path: string; content: string | null }> | null {
  const other = [...new Set([...here.keys(), ...theirs.keys()])].filter((path) => here.get(path) !== theirs.get(path)).sort()
  return other.length === 0 ? null : other.map((path) => ({ path, content: theirs.get(path) ?? null }))
}
/** The files as they stood in the repository. */
export function withUpstream(files: SkillFiles, upstream: ReadonlyArray<{ path: string; content: string | null }> | null): Map<string, string> {
  const out = new Map(files)
  for (const { path, content } of upstream ?? []) {
    if (content === null) out.delete(path)
    else out.set(path, content)
  }
  return out
}
