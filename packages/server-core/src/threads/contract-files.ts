/**
 * DSI-1: the API contracts a work item's thread gets as files (`WorkItemThreadInput.contracts`).
 *
 * They come with the call that starts the thread and are kept with the project's thread records, by run
 * (`threads/contracts/<runId>/<spec>/api/<file name>`), because the thread's worktree is made later and may be removed and
 * come back. `placeRunContracts` copies them into the checkout, in `.nexgile/contracts/`: the layout contracts refer to
 * each other by, in a folder whose own `.gitignore` leaves all of it out of git, so they are never part of the thread's
 * changes. Nothing is written through a link a repository put there.
 */
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from '@nexgile/shared/utils/guarded-fs'
import { dirname, join } from 'node:path'
import { getProjectThreadsPath } from '@nexgile/shared/threads/storage'
import { isWorkItemContractPath, WORK_ITEM_CONTRACTS_FOLDER, WORK_ITEM_CONTRACTS_MAX, WORK_ITEM_CONTRACTS_MAX_BYTES, type WorkItemContract } from '@nexgile/shared/threads/work-items'

const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/

/** The folder a run's contracts are kept in, or null for a run id that is no file name. */
function keptIn(root: string, projectSlug: string, runId: string): string | null {
  return RUN_ID.test(runId) ? join(getProjectThreadsPath(root, projectSlug), 'contracts', runId) : null
}

/** Why `contracts` of a start request cannot be taken, or null. */
export function contractsProblem(contracts: unknown): string | null {
  if (contracts === undefined) return null
  if (!Array.isArray(contracts)) return 'The API contracts are a list of files.'
  if (contracts.length > WORK_ITEM_CONTRACTS_MAX) return `A thread takes at most ${WORK_ITEM_CONTRACTS_MAX} files of API contracts.`
  const paths = new Set<string>()
  let bytes = 0
  for (const c of contracts as Partial<WorkItemContract>[]) {
    if (!isWorkItemContractPath(c?.path) || typeof c.text !== 'string') return 'An API contract is a file <spec>/api/<name> with its text.'
    // the same file on a system that does not tell letters' case apart
    if (paths.has(c.path.toLowerCase())) return 'Two API contracts have the same path.'
    paths.add(c.path.toLowerCase())
    bytes += Buffer.byteLength(c.text)
  }
  return bytes > WORK_ITEM_CONTRACTS_MAX_BYTES ? `The API contracts of a thread are at most ${WORK_ITEM_CONTRACTS_MAX_BYTES} bytes together.` : null
}

/** Keeps a run's contracts (checked with `contractsProblem`) until its worktree is there. */
export function keepRunContracts(root: string, projectSlug: string, runId: string, contracts: readonly WorkItemContract[]): void {
  const dir = keptIn(root, projectSlug, runId)
  if (!dir || contracts.length === 0) return
  rmSync(dir, { recursive: true, force: true })
  for (const { path, text } of contracts) {
    const file = join(dir, ...path.split('/'))
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, text)
  }
}

/** Lets go of a run's contracts (its thread was refused). */
export function dropRunContracts(root: string, projectSlug: string, runId: string): void {
  const dir = keptIn(root, projectSlug, runId)
  if (dir) rmSync(dir, { recursive: true, force: true })
}

/** `folder/part` as a folder of its own: made when it is not there, refused when it is a link or a file. */
export function ownFolder(folder: string, part: string, what = `the spec's API contracts cannot be put in ${WORK_ITEM_CONTRACTS_FOLDER}/`): string {
  const path = join(folder, part)
  let found
  try {
    found = lstatSync(path)
  } catch {
    mkdirSync(path)
    return path
  }
  if (!found.isDirectory()) throw new Error(`${part} in the repository is ${found.isSymbolicLink() ? 'a link' : 'a file'}, so ${what}`)
  return path
}

/**
 * Puts the contracts kept for `runId` into `checkout`, as they were sent (a thread that changed one gets it back).
 * Returns their paths there; none when the run has none. Throws when the repository has something else in their place.
 */
export function placeRunContracts(root: string, projectSlug: string, runId: string | undefined, checkout: string): string[] {
  const dir = runId ? keptIn(root, projectSlug, runId) : null
  if (!dir || !existsSync(dir)) return []
  let into = checkout
  for (const part of WORK_ITEM_CONTRACTS_FOLDER.split('/')) into = ownFolder(into, part)
  writeOver(into, '.gitignore', '*\n')
  const placed: string[] = []
  for (const spec of readdirSync(dir)) {
    const api = ownFolder(ownFolder(into, spec), 'api')
    for (const name of readdirSync(join(dir, spec, 'api'))) {
      writeOver(api, name, readFileSync(join(dir, spec, 'api', name)))
      placed.push(`${WORK_ITEM_CONTRACTS_FOLDER}/${spec}/api/${name}`)
    }
  }
  return placed.sort()
}

/** Writes `name` in `folder`. A link or a folder of that name goes first: writing would follow it. */
export function writeOver(folder: string, name: string, text: string | Buffer): void {
  const file = join(folder, name)
  if (existsSync(file) || isLink(file)) rmSync(file, { recursive: true, force: true })
  writeFileSync(file, text)
}

function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink()
  } catch {
    return false
  }
}
