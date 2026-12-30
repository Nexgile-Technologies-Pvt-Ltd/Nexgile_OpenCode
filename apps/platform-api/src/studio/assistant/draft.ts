/**
 * The draft of a chat (STU-3): what the assistant proposes and nobody took yet. It lies over the version of the project that the assistant
 * saw. When somebody saves a newer one, the draft is brought onto it as two people's changes are joined (`@nexgile/agent-spec/merge`). A
 * file in which both changed the same place leaves the draft: the project never loses what a person wrote.
 */
import { type OrgTx, wholeText } from '@nexgile/db'
import type { Conflict } from '@nexgile/agent-spec/merge'
import { STUDIO_PROJECT_LIMITS, type StudioDraft, type StudioDraftAccepted, type StudioDraftFile } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { withoutClosedQuotes } from '../comparison/service.ts'
import { currentMap, entryOfFile } from '../ontology/catch-up.ts'
import { refuseFiles } from '../projects/files.ts'
import { conflictJson, holdProject, saveVersion, type StudioActor, type StudioEnv } from '../projects/service.ts'
import { filesOf, readFiles, type ProjectRow } from '../projects/store.ts'
import { packageReading } from '../reading/index.ts'
import type { Texts } from '../reading/tasks.ts'
import { layOver, saysWhatIsWanted, type Changes } from './propose.ts'
import { insertMessage, isStreaming, lastAnswer, lockChat, readDraft, touchChat, writeDraft, type DraftRow } from './store.ts'

type Lying = Pick<DraftRow, 'baseVersion' | 'files'>
/** What the assistant says about a draft goes with its last file. */
const NOTHING_SAID = { summary: '', testsBecause: '' }

export interface OntoNewest {
  /** The draft over the newest version. */
  files: Changes
  /** Files that others changed since the assistant saw them. */
  moved: string[]
  /** The places that both changed, and their files, which are not in `files`. */
  conflicts: Conflict[]
  outdated: string[]
}

export const textsOf = async (tx: OrgTx, projectId: string, version: number, paths: readonly string[] | null = null): Promise<Texts> =>
  (await readFiles(tx, projectId, version, paths)).map(({ path, content }) => [path, content])

/** The draft as it lies over version `newest` of the project. */
export async function ontoNewest(tx: OrgTx, projectId: string, { baseVersion, files }: Lying, newest: number): Promise<OntoNewest> {
  if (baseVersion === newest) return { files, moved: [], conflicts: [], outdated: [] }
  const sums = async (version: number) => new Map((await filesOf(tx, projectId, version)).map((file) => [file.path, file.sha256]))
  const [was, is] = [await sums(baseVersion), await sums(newest)]
  const moved = new Set([...was.keys(), ...is.keys()].filter((path) => was.get(path) !== is.get(path)))
  const both = files.filter(([path]) => moved.has(path)).map(([path]) => path)
  const base = new Map(await textsOf(tx, projectId, baseVersion, both))
  const theirs = new Map(await textsOf(tx, projectId, newest, both))
  const mine = new Map(files.flatMap(([path, content]) => (moved.has(path) && content !== null ? [[path, content] as const] : [])))

  const join = (paths: readonly string[]) => {
    const of = (texts: ReadonlyMap<string, string>) => new Map(paths.flatMap((path) => (texts.has(path) ? [[path, texts.get(path)!] as const] : [])))
    return packageReading().join(of(base), of(theirs), of(mine))
  }
  let conflicts: Conflict[] = []
  let outdated = new Set<string>()
  let joined = both.length > 0 ? await join(both) : { kind: 'joined' as const, files: new Map<string, string>() }
  if (joined.kind === 'conflict') {
    conflicts = joined.conflicts
    outdated = new Set(conflicts.map(({ file }) => file))
    joined = await join(both.filter((path) => !outdated.has(path)))
  }
  // what goes together only in part is left out as a whole
  if (joined.kind === 'conflict') {
    conflicts = [...conflicts, ...joined.conflicts]
    outdated = new Set(both)
  }
  const texts = joined.kind === 'conflict' ? new Map<string, string>() : joined.files
  return {
    files: files.flatMap(([path, content]): Changes => {
      if (!moved.has(path)) return [[path, content]]
      if (outdated.has(path)) return []
      const now = texts.get(path) ?? null
      return now === (theirs.get(path) ?? null) ? [] : [[path, now]]
    }),
    moved: [...moved].sort(),
    conflicts,
    outdated: [...outdated].sort(),
  }
}

/**
 * Brings the draft of a chat onto the newest version of its project, because the assistant looks at it now, and says in the chat which
 * changes that ended. The caller holds the chat.
 */
export async function bringUpToDate(tx: OrgTx, project: Pick<ProjectRow, 'id' | 'version'>, chatId: string, at: Date): Promise<{ draft: DraftRow; moved: string[]; outdated: string[] }> {
  const draft = await readDraft(tx, chatId)
  if (draft?.baseVersion === project.version) return { draft, moved: [], outdated: [] }
  const { files, moved, outdated } = draft ? await ontoNewest(tx, project.id, draft, project.version) : { files: [], moved: [], outdated: [] }
  const next = { baseVersion: project.version, ...(files.length > 0 ? { summary: draft!.summary, testsBecause: draft!.testsBecause } : NOTHING_SAID), files }
  await writeDraft(tx, chatId, draft?.revision ?? null, next, at)
  return { draft: { ...next, revision: (draft?.revision ?? 0) + 1 }, moved, outdated }
}

/** A line in the chat for each file that the assistant's change is gone of, unless there is none. */
export async function noteOutdated(tx: OrgTx, chatId: string, files: readonly string[], at: Date): Promise<void> {
  if (files.length > 0) await insertMessage(tx, { id: Bun.randomUUIDv7(), chatId, role: 'note', note: { kind: 'outdated', files: [...files] }, at })
}

function fileJson(before: ReadonlyMap<string, string>, [path, content]: Changes[number]): StudioDraftFile {
  return { path, change: content === null ? 'deleted' : before.has(path) ? 'changed' : 'added', content }
}

/** What the person would take. Null: nothing is proposed. */
export async function viewDraft(tx: OrgTx, userId: string, project: ProjectRow, chatId: string): Promise<StudioDraft | null> {
  const draft = await readDraft(tx, chatId)
  if (!draft || draft.files.length === 0) return null
  const { files, conflicts } = await ontoNewest(tx, project.id, draft, project.version)
  if (files.length === 0 && conflicts.length === 0) return null
  const before = await textsOf(tx, project.id, project.version)
  const proposed = await packageReading().propose({ package: before, draft: files, changes: [] })
  const compared = await packageReading().compare({ before, after: layOver(before, files), histories: [], backwards: false })
  const known = new Map(before)
  // of a package that is too large to look into, each test and judge that has other words
  const touched = proposed?.tests ?? files.flatMap(([path, content]) => (saysWhatIsWanted(path) && known.has(path) ? [{ path, change: content === null ? 'deleted' : 'changed' }] : []))
  return {
    revision: draft.revision,
    version: project.version,
    summary: draft.summary,
    files: files.map((file) => fileJson(known, file)),
    conflicts: conflicts.slice(0, STUDIO_PROJECT_LIMITS.conflicts).map(conflictJson),
    tests: { changed: touched.filter(({ change }) => change === 'changed').map(({ path }) => path), deleted: touched.filter(({ change }) => change === 'deleted').map(({ path }) => path), because: draft.testsBecause },
    check: proposed?.check ?? null,
    comparison: compared && { ...compared, changes: await withoutClosedQuotes(tx, userId, compared.changes) },
  }
}

const draftChanged = (revision: number | null) => new ApiError('conflict', 'The draft is another one by now. Look at it again.', { details: { reason: 'draft_changed', revision } })

/** The draft that the person saw, held until the end of the transaction. */
async function seenDraft(tx: OrgTx, chatId: string, revision: number): Promise<DraftRow> {
  await lockChat(tx, chatId)
  const answer = await lastAnswer(tx, chatId)
  if (answer && (await isStreaming(tx, answer.id))) throw new ApiError('turn_in_progress', 'The assistant still works on this draft. Stop it, or wait until it is done.')
  const draft = await readDraft(tx, chatId)
  if (!draft || draft.revision !== revision || draft.files.length === 0) throw draftChanged(draft?.revision ?? null)
  return draft
}

/** The named files, or all of them. 409 for one that the draft does not have. */
function chosenOf(draft: DraftRow, files: readonly string[] | undefined): Set<string> {
  const all = new Set(draft.files.map(([path]) => path))
  if (!files) return all
  if (files.some((path) => !all.has(path))) throw draftChanged(draft.revision)
  return new Set(files)
}

/** One line without control characters, as the sentence of a version is. */
const sentence = (text: string): string => {
  const line = text.replace(/[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu, ' ').replace(/ +/g, ' ').trim()
  return line.length <= STUDIO_PROJECT_LIMITS.message ? line : wholeText(`${line.slice(0, STUDIO_PROJECT_LIMITS.message - 1).trimEnd()}…`)
}

/**
 * Saves the chosen files as one version in the person's name, written by the assistant. What a model may not decide is checked here once
 * more: a draft never sets a limit to "none", and never brings an approval.
 */
export async function acceptDraft(
  env: StudioEnv, tx: OrgTx, actor: StudioActor, projectId: string, chatId: string, choice: { revision: number; files?: readonly string[] | undefined; message?: string | undefined },
): Promise<StudioDraftAccepted> {
  const project = await holdProject(tx, projectId)
  const draft = await seenDraft(tx, chatId, choice.revision)
  const chosen = chosenOf(draft, choice.files)
  const { files, conflicts, outdated } = await ontoNewest(tx, projectId, draft, project.version)
  const inTheWay = conflicts.filter(({ file }) => chosen.has(file))
  if (inTheWay.length > 0) {
    const named = inTheWay.slice(0, STUDIO_PROJECT_LIMITS.conflicts).map(conflictJson)
    throw new ApiError('conflict', 'Somebody else changed the same place.', { details: { reason: 'same_place_changed', base: draft.baseVersion, currentVersion: project.version, conflicts: named, total: inTheWay.length } })
  }
  const taken = files.filter(([path]) => chosen.has(path))
  const left = files.filter(([path]) => !chosen.has(path))
  const proposed = await packageReading().propose({ package: await textsOf(tx, projectId, project.version), draft: [], changes: taken })
  if (!proposed) throw new ApiError('limit_reached', 'This package is too large for the assistant. Make the change by hand.', { details: { limit: 'studio_assistant_package', reason: 'too_large' } })
  refuseFiles(proposed.refused.map(({ file, line, message }) => ({ file, code: 'not_readable' as const, message, ...(line !== undefined && { line }) })))

  const saved = await saveVersion(env, tx, actor, projectId, {
    base: project.version,
    message: choice.message || sentence(draft.summary),
    files: proposed.draft.flatMap(([path, content]) => (content === null ? [] : [{ path, content }])),
    deleted: proposed.draft.flatMap(([path, content]) => (content === null ? [path] : [])),
  }, 'assistant')

  const at = new Date(env.now())
  // the map knows a rule from the moment it is taken: when a person takes it out later, it stays out
  if (taken.some(([path]) => entryOfFile(path))) await currentMap(tx, { id: projectId, version: saved.version.version, updatedBy: actor.userId, updatedAt: at })
  await writeDraft(tx, chatId, draft.revision, { baseVersion: saved.version.version, ...(left.length > 0 ? { summary: draft.summary, testsBecause: draft.testsBecause } : NOTHING_SAID), files: left }, at)
  await insertMessage(tx, { id: Bun.randomUUIDv7(), chatId, role: 'note', note: { kind: 'accepted', version: saved.version.version, files: taken.map(([path]) => path) }, at })
  await noteOutdated(tx, chatId, outdated, at)
  await touchChat(tx, chatId, at)
  return { version: saved.version, check: proposed.check, left: left.length }
}

/** Throws the chosen files of the draft away. Nothing of the project changes. */
export async function refuseDraft(env: Pick<StudioEnv, 'now'>, tx: OrgTx, chatId: string, choice: { revision: number; files?: readonly string[] | undefined }): Promise<{ left: number }> {
  const draft = await seenDraft(tx, chatId, choice.revision)
  const chosen = chosenOf(draft, choice.files)
  const files = draft.files.filter(([path]) => !chosen.has(path))
  const at = new Date(env.now())
  await writeDraft(tx, chatId, draft.revision, { baseVersion: draft.baseVersion, ...(files.length > 0 ? { summary: draft.summary, testsBecause: draft.testsBecause } : NOTHING_SAID), files }, at)
  await insertMessage(tx, { id: Bun.randomUUIDv7(), chatId, role: 'note', note: { kind: 'refused', files: [...chosen] }, at })
  await touchChat(tx, chatId, at)
  return { left: files.length }
}
