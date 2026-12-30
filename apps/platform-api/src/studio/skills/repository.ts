/**
 * Skills that stand in a repository (LIB-2, BLD-7), connected or open to everybody (`place.ts`). A person names the place, and sees what is there
 * before anything comes in. What comes in is read again at the commit that was looked at, so a push meanwhile changes nothing.
 */
import type { StudioSkillLicence, StudioSkillNotice } from '@nexgile/platform-client'
import { valueOfFile } from '@nexgile/agent-spec/files'
import { filePath, PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { isLicenceFile, licenceOf, SKILL_TEXT, skillsAmong, type FoundSkill, type SkillEntry } from '@nexgile/agent-spec/skills'
import { ApiError } from '../../http/errors.ts'
import type { GitTreeEntry } from '../../specs/repo-sync/git-host.ts'
import type { OpenTree } from '../../specs/repo-sync/open-git.ts'
import { FilesTooLarge, type SkillPlace } from './place.ts'

/** So many files, and bytes of them, are read for one look. What is beyond waits for a look at a folder nearer to it. */
export const LOOK_LIMITS = { files: 600, bytes: 40 * 1024 * 1024 } as const
/** Of the words of a licence only the beginning counts. */
const LICENCE_CHARACTERS = 200_000
/** A file that Git LFS keeps elsewhere: only its address stands in the repository. */
const KEPT_ELSEWHERE = 'version https://git-lfs.github.com/spec/'

const TEXT = /(?:^|\/)skill\.md$/i

/** A skill where it stands. */
export interface SkillHere extends FoundSkill {
  /** Over the names, kinds and ids of all files of its folder: the same as long as nothing in it changes. */
  sum: string
  /** Null: a connected repository. */
  licence: StudioSkillLicence | null
}
export interface SkillsHere {
  /** The folder that was looked through. */
  folder: string
  skills: SkillHere[]
  isMore: boolean
}

export class SkillsInRepository {
  constructor(readonly place: SkillPlace) {}

  /** The skills in a folder, or the one to which a file belongs, at most `most` of them. */
  async skills(commit: string, said: string, most: number): Promise<SkillsHere> {
    let [folder, tree] = [said, await this.place.tree(commit, said)]
    if (tree.isFile) {
      folder = folderAbove(said)
      tree = await this.place.tree(commit, folder)
    }
    let found = foldersIn(tree.entries, folder)
    if (found.length === 0 && folder !== '') {
      // a link may lead to a program or a template of a skill
      const all = tree.above.length > 0 ? tree.above.flat() : (await this.place.tree(commit, '')).entries
      const own = nearest(all, folder)
      if (own !== null) {
        ;[folder, found] = [own, [own]]
        tree = await this.place.tree(commit, own)
      }
    }
    if (found.length === 0) throw new ApiError('not_found', folder === '' ? 'This repository has no file "SKILL.md".' : `There is no file "SKILL.md" in the folder "${folder}".`, { details: { reason: 'no_skill' } })
    const skills = await this.readThese(commit, withinReach(found, tree.entries).slice(0, most), tree)
    return { folder, skills, isMore: skills.length < found.length }
  }

  private async readThese(commit: string, folders: readonly string[], { entries, above }: Pick<OpenTree, 'entries' | 'above'>): Promise<SkillHere[]> {
    const all = [...above.flat(), ...entries]
    const licences = new Map(folders.map((at) => [at, this.place.isConnected ? [] : licencesAbove(all, at)]))
    const read = await this.readAll(commit, folders.map((at) => [...inFolder(entries, at).filter(isRead), ...licences.get(at)!]))
    return folders.slice(0, read.length).map((at, index) => this.skillOf(at, inFolder(entries, at), licences.get(at)!, read[index]!))
  }

  /** The skills of exactly these folders, in this order. Refuses one that is none, and more than can be read at once. */
  async these(commit: string, folders: readonly string[]): Promise<SkillHere[]> {
    const tree = await this.place.tree(commit, folderOfAll(folders))
    const none = folders.find((folder) => !filesOf(tree.entries, folder).some(({ path }) => TEXT.test(path)))
    if (none !== undefined) throw new ApiError('not_found', `There is no file "SKILL.md" in the folder "${none}" itself.`, { details: { reason: 'no_skill', folder: none } })
    const skills = withinReach(folders, tree.entries).length < folders.length ? [] : await this.readThese(commit, folders, tree)
    if (skills.length < folders.length) throw new ApiError('conflict', 'These are more files than can be read at once. Take fewer skills with one press.', { details: { reason: 'too_much_at_once' } })
    return skills
  }
  /** The one skill of exactly this folder. */
  async one(commit: string, folder: string): Promise<SkillHere> {
    return (await this.these(commit, [folder]))[0]!
  }

  /** The sum of a folder without reading a file, or null when it is there no more, or no skill any more. */
  async sumOf(commit: string, folder: string): Promise<string | null> {
    const { entries } = await this.place.tree(commit, folder)
    return sumIn(entries, folder)
  }

  /** What the files of each of these lists hold, all with one question. When that is too much, list by list, until there is no room for one more. */
  private async readAll(commit: string, lists: readonly GitTreeEntry[][]): Promise<Array<Map<string, Uint8Array | null>>> {
    const limits = { each: PACKAGE_LIMITS.fileBytes, all: LOOK_LIMITS.bytes }
    const few = lists.map((list) => (list.length > LOOK_LIMITS.files ? [] : list))
    try {
      const all = await this.place.files(commit, few.flat(), limits)
      return lists.map(() => all)
    } catch (err) {
      if (!(err instanceof FilesTooLarge)) throw err
    }
    const out: Array<Map<string, Uint8Array | null>> = []
    let left: number = LOOK_LIMITS.bytes
    for (const list of few) {
      const read = await this.place.files(commit, list, { ...limits, all: Math.max(left, 1) }).catch((err: unknown) => {
        if (!(err instanceof FilesTooLarge)) throw err
        // the first of all is always shown: its own limits say what is too much
        return out.length === 0 ? new Map(list.map(({ sha }) => [sha, null])) : null
      })
      if (read === null) break
      left -= [...read.values()].reduce((sum, bytes) => sum + (bytes?.byteLength ?? 0), 0)
      out.push(read)
    }
    return out
  }

  private skillOf(folder: string, entries: readonly GitTreeEntry[], licences: readonly GitTreeEntry[], read: ReadonlyMap<string, Uint8Array | null>): SkillHere {
    const before = folder === '' ? '' : `${folder}/`
    // of a folder that has far too many files only their number counts
    const isTooMuch = entries.length > LOOK_LIMITS.files
    const found = skillsAmong(entries.map((entry): SkillEntry => {
      const as = entryOf(entry, before)
      const bytes = as.kind === 'file' && !isTooMuch ? read.get(entry.sha) ?? null : null
      const size = bytes?.byteLength ?? (as.kind === 'file' ? Math.max(entry.size ?? 0, isTooMuch ? 0 : PACKAGE_LIMITS.fileBytes + 1) : 0)
      return { ...as, size, read: () => bytes ?? new Uint8Array() }
    }))
    // other files of a repository stand beside a skill at its top
    const own = found.ok ? found.skills.find((skill) => skill.folder === '') : undefined
    const wrong = !found.ok && found.why === 'leaves' ? { file: found.file, message: 'This name leads out of the folder of the skill.' } : { file: '', message: 'Nobody can read this folder as a skill.' }
    const skill = own ?? { folder: '', name: 'skill', description: '', files: new Map<string, Uint8Array>(), notes: [], mistakes: [wrong] }
    const elsewhere = [...skill.files].filter(([, bytes]) => isKeptElsewhere(bytes)).map(([file]) => ({ file, message: 'Git LFS keeps this file elsewhere, and only its address stands in the repository. Take the skill in as a zip.' }))
    const wordsAt = ({ path, sha }: GitTreeEntry): [string, string] => [path, new TextDecoder().decode(read.get(sha) ?? new Uint8Array()).slice(0, LICENCE_CHARACTERS)]
    return {
      ...skill, folder, mistakes: [...skill.mistakes, ...elsewhere], sum: sumOf(entries, before),
      licence: this.place.isConnected ? null : licenceOf({
        head: licenceInHead(skill), own: entries.filter(({ path, type }) => type === 'blob' && isLicenceFile(path) && !path.slice(before.length).includes('/')).map(wordsAt), above: licences.map(wordsAt),
      }),
    }
  }
}

// ── which folders are skills ─────────────────────────────────────────────────

/** Which folders are skills says the listing alone: nothing is read yet. */
function foldersIn(entries: readonly GitTreeEntry[], folder: string): string[] {
  const before = folder === '' ? '' : `${folder}/`
  const seen = skillsAmong(entries.filter(({ path, type }) => type !== 'tree' && TEXT.test(path) && path.startsWith(before)).map((entry) => ({ ...entryOf(entry, before), size: 0, read: () => new Uint8Array() })))
  return seen.ok ? seen.skills.map((skill) => `${before}${skill.folder}`.replace(/\/$/, '')) : []
}

/** The nearest folder in which all of these are. */
function folderOfAll(folders: readonly string[]): string {
  const [first = [], ...others] = folders.map((folder) => folder.split('/'))
  const same = first.findIndex((part, at) => others.some((other) => other[at] !== part))
  return (same < 0 ? first : first.slice(0, same)).join('/')
}
const folderAbove = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')))
const foldersAbove = (folder: string): string[] => {
  const out: string[] = []
  for (let at = folder; at !== ''; ) out.push((at = folderAbove(at)))
  return out
}
const filesOf = (entries: readonly GitTreeEntry[], folder: string): GitTreeEntry[] => entries.filter(({ path, type }) => type === 'blob' && folderAbove(path) === folder)
/** The nearest folder above this one that is a skill. */
const nearest = (entries: readonly GitTreeEntry[], folder: string): string | null => foldersAbove(folder).find((above) => filesOf(entries, above).some(({ path }) => TEXT.test(path))) ?? null
/** The files with a licence in the nearest folder above that has one. */
const licencesAbove = (entries: readonly GitTreeEntry[], folder: string): GitTreeEntry[] =>
  foldersAbove(folder).map((above) => filesOf(entries, above).filter(({ path, mode }) => mode !== '120000' && isLicenceFile(path)).slice(0, 5)).find((files) => files.length > 0) ?? []

/** The first folders whose files can be read in one go. The first of all is always among them: its own limits say what is too much. */
function withinReach(folders: readonly string[], entries: readonly GitTreeEntry[]): string[] {
  let [files, bytes] = [0, 0]
  const reach: string[] = []
  for (const folder of folders) {
    const own = inFolder(entries, folder)
    files += own.length
    bytes += own.reduce((sum, { size }) => sum + Math.min(size ?? 0, PACKAGE_LIMITS.fileBytes), 0)
    if (reach.length > 0 && (files > LOOK_LIMITS.files || bytes > LOOK_LIMITS.bytes)) break
    reach.push(folder)
  }
  return reach
}

/** All files below a folder. */
const inFolder = (entries: readonly GitTreeEntry[], folder: string): GitTreeEntry[] => entries.filter(({ path, type }) => type !== 'tree' && (folder === '' || path.startsWith(`${folder}/`)))
const isLink = ({ type, mode }: GitTreeEntry): boolean => type === 'commit' || mode === '120000'
const isRead = (entry: GitTreeEntry): boolean => !isLink(entry)
const entryOf = (entry: GitTreeEntry, before: string): Pick<SkillEntry, 'name' | 'kind'> => ({ name: entry.path.slice(before.length), kind: isLink(entry) ? 'link' : 'file' })

/** Over the listing alone. */
function sumOf(entries: readonly GitTreeEntry[], before: string): string {
  const lines = entries.map(({ path, mode, sha }) => `${path.slice(before.length)}\0${mode.padStart(6, '0')}\0${sha}`).sort()
  return new Bun.CryptoHasher('sha256').update(lines.join('\n')).digest('hex')
}
/** The sum of a folder in a listing. Null: there is no skill in it. */
export function sumIn(entries: readonly GitTreeEntry[], folder: string): string | null {
  const own = inFolder(entries, folder)
  return filesOf(own, folder).some(({ path }) => TEXT.test(path)) ? sumOf(own, folder === '' ? '' : `${folder}/`) : null
}

function licenceInHead({ name, files }: Pick<FoundSkill, 'name' | 'files'>): string {
  const text = files.get(SKILL_TEXT)
  if (!text) return ''
  try {
    const { license } = valueOfFile(filePath('skills', name), text) as { license?: unknown }
    return typeof license === 'string' ? license : ''
  } catch {
    return ''
  }
}

/** What a person has to know of the licence of a skill that somebody outside wrote, at the file that says so when the skill has it. */
export function licenceNotices({ licence, files, folder }: Pick<SkillHere, 'licence' | 'files' | 'folder'>): StudioSkillNotice[] {
  if (licence === null || licence.kind === 'free' || licence.kind === 'conditions') return []
  if (licence.kind === 'none') return [{ code: 'no_licence', file: SKILL_TEXT }]
  const before = folder === '' ? '' : `${folder}/`
  const own = licence.file?.startsWith(before) ? licence.file.slice(before.length) : ''
  return [{ code: licence.kind === 'forbids' ? 'licence_forbids' : 'licence_unknown', file: files.has(own) ? own : SKILL_TEXT, ...(licence.name !== '' && { what: licence.name }) }]
}

/** What stands in Git in place of a large file. */
export const isKeptElsewhere = (bytes: Uint8Array): boolean => bytes.byteLength < 1024 && new TextDecoder().decode(bytes.subarray(0, KEPT_ELSEWHERE.length)) === KEPT_ELSEWHERE
