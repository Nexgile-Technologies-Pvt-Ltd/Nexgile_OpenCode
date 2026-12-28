/**
 * CWK-2: what the agents of a run's plan read, as files in its checkout: `.nexgile/run/`.
 *
 * A sub-task that only reads has neither the thread's task nor the tools of Specs, so what the item says, the documents of its spec that
 * the branch does not have, documents of the project and what was said in its meetings are put there as files. They come with the call that starts
 * the thread and are kept with the project's thread records by run, as API contracts are (`contract-files.ts`), because the worktree is
 * made later and may be removed and come back. The folder's own `.gitignore` leaves all of it out of git, so it is never part of the
 * thread's changes. Nothing is written through a link that a repository put there.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { getProjectThreadsPath } from '@nexgile/shared/threads/storage'
import type { WorkItemThreadInput } from '@nexgile/shared/threads/work-items'
import { ownFolder, writeOver } from './contract-files'

export const RUN_FILES_FOLDER = '.nexgile/run'
/** The longest file, in characters. */
export const RUN_FILE_MAX = 60_000

const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/
/** `item.md`, `design.md`, `documents/1-brand-guide.md`: one folder at most, and nothing that leads elsewhere. */
const PATH = /^(?:(?:documents|meetings)\/)?[a-z0-9][a-z0-9-]{0,90}\.md$/

export interface RunFile {
  path: string
  text: string
}

const fileName = (title: string): string => title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '')
const cut = (text: string): string => (text.length > RUN_FILE_MAX ? `${text.slice(0, RUN_FILE_MAX)}\n[… ${text.length - RUN_FILE_MAX} more characters are not here]` : text)
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** The files of a run, from what it is started with. */
export function runFilesOf(input: WorkItemThreadInput): RunFile[] {
  const files: RunFile[] = []
  const add = (path: string, text: string) => {
    if (text.trim() && PATH.test(path) && !files.some(file => file.path === path)) files.push({ path, text: `${cut(text.trim())}\n` })
  }
  const criteria = (Array.isArray(input.acceptance) ? input.acceptance : []).filter((line): line is string => typeof line === 'string').map(oneLine).filter(Boolean)
  add('item.md', [
    `# ${oneLine(input.item.key)}: ${oneLine(input.title)}`,
    input.brief.trim(),
    ...(criteria.length ? [`## Acceptance criteria\n\n${criteria.map((line, i) => `${i + 1}. ${line}`).join('\n')}`] : []),
    ...(input.meetingsLeftOut?.length ? [`Meetings that this comes from too and that are not among these files: ${input.meetingsLeftOut.slice(0, 20).map(oneLine).join(', ')}.`] : []),
  ].filter(Boolean).join('\n\n'))
  for (const doc of input.specDocuments ?? []) add(`${fileName(doc.kind) || 'spec'}.md`, doc.markdown)
  ;(input.projectDocuments ?? []).forEach((doc, i) => add(`documents/${[i + 1, fileName(doc.title)].filter(Boolean).join('-')}.md`, `# ${oneLine(doc.title)}\n\n${doc.markdown}`))
  ;(input.meetings ?? []).forEach((meeting, i) => add(`meetings/${[i + 1, fileName(meeting.title)].filter(Boolean).join('-')}.md`, `# ${oneLine(meeting.title)}${meeting.date ? ` (${oneLine(meeting.date)})` : ''}\n\n${meeting.markdown}`))
  return files
}

/** The "Done when" lines of a run's `item.md`. */
export function criteriaOfItemFile(text: string): string[] {
  const section = text.split('\n## Acceptance criteria\n').at(-1)
  if (section === undefined || section === text) return []
  return section.split('\n').flatMap(line => /^\d+\. (.+)$/.exec(line.trim())?.[1] ?? [])
}

function keptIn(root: string, projectSlug: string, runId: string): string | null {
  return RUN_ID.test(runId) ? join(getProjectThreadsPath(root, projectSlug), 'run-files', runId) : null
}

/** Keeps a run's files until its worktree is there. */
export function keepRunFiles(root: string, projectSlug: string, runId: string, files: readonly RunFile[]): void {
  const dir = keptIn(root, projectSlug, runId)
  if (!dir || files.length === 0) return
  rmSync(dir, { recursive: true, force: true })
  for (const { path, text } of files) {
    if (!PATH.test(path)) continue
    const file = join(dir, ...path.split('/'))
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, text)
  }
}

/** The files kept for a run, as they were sent: what an agent did to the ones in its checkout is not in them. */
export function keptRunFiles(root: string, projectSlug: string, runId: string | undefined): RunFile[] {
  const dir = runId ? keptIn(root, projectSlug, runId) : null
  if (!dir || !existsSync(dir)) return []
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.md'))
    .map(entry => {
      const file = join(entry.parentPath, entry.name)
      return { path: relative(dir, file).split(sep).join('/'), text: readFileSync(file, 'utf-8') }
    })
}

/** Lets go of a run's files (its thread was refused). */
export function dropRunFiles(root: string, projectSlug: string, runId: string): void {
  const dir = keptIn(root, projectSlug, runId)
  if (dir) rmSync(dir, { recursive: true, force: true })
}

/** The run's files that are in `checkout`, for the message that names them to the agent. */
export function placedRunFiles(checkout: string): string[] {
  try {
    return readdirSync(join(checkout, ...RUN_FILES_FOLDER.split('/')), { recursive: true, withFileTypes: true })
      .filter(entry => entry.isFile() && entry.name.endsWith('.md'))
      .map(entry => relative(checkout, join(entry.parentPath, entry.name)).split(sep).join('/'))
      .sort()
  } catch {
    return []
  }
}

/**
 * Puts the files kept for `runId` into `checkout`, as they were sent, and returns their paths there; none when the run has none.
 * Throws when the repository has something else in their place.
 */
export function placeRunFiles(root: string, projectSlug: string, runId: string | undefined, checkout: string): string[] {
  const dir = runId ? keptIn(root, projectSlug, runId) : null
  if (!dir || !existsSync(dir)) return []
  const why = `the documents of the run cannot be put in ${RUN_FILES_FOLDER}/`
  let into = checkout
  for (const part of RUN_FILES_FOLDER.split('/')) into = ownFolder(into, part, why)
  writeOver(into, '.gitignore', '*\n')
  const placed: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      writeOver(into, entry.name, readFileSync(join(dir, entry.name)))
      placed.push(`${RUN_FILES_FOLDER}/${entry.name}`)
      continue
    }
    const folder = ownFolder(into, entry.name, why)
    for (const name of readdirSync(join(dir, entry.name))) {
      writeOver(folder, name, readFileSync(join(dir, entry.name, name)))
      placed.push(`${RUN_FILES_FOLDER}/${entry.name}/${name}`)
    }
  }
  return placed.sort()
}
