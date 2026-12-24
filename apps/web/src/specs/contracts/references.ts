/**
 * The other contracts of the project a contract refers to (DSI-1), as the worker needs them: `./items.yaml` in the same
 * spec, `../../checkout/api/orders.yaml` in another. The worker says which files a text names; those the project has
 * are read from the API (a text once for each revision) and the task runs again with them. A file the project does not
 * have is the check's finding; a web address is never read.
 */
import { contractPath } from '@nexgile/spec-model/contracts/files'
import type { SpecsClient } from '../hooks/useSpecsProject'
import type { ContractClient, ContractTask, ContractTaskResult, ContractTexts } from './worker-client'

/** As the server's (`apps/platform-api/src/specs/contracts/texts.ts`): a contract that reaches more is not checked. */
export const MAX_REACHED_FILES = 50
export const MAX_REACHED_CHARS = 20 * 1024 * 1024
/** The list of the project's contracts is read again at most this often. */
export const LIBRARY_REFRESH_MS = 30_000

export class TooManyReferences extends Error {
  override readonly name = 'TooManyReferences'
  readonly code = 'too_many_references'
}

export interface ContractLibrary {
  /** The texts of those of `paths` the project has; it throws {@link TooManyReferences} when they are more than `most`. */
  read(paths: readonly string[], most?: number): Promise<Array<[path: string, text: string]>>
  /** The list is read again at the next question (someone added, renamed or changed a contract). */
  forget(): void
}

export function createContractLibrary(api: SpecsClient, orgId: string, projectId: string, now: () => number = () => Date.now()): ContractLibrary {
  let index: Promise<Map<string, { id: string; revision: number }>> | null = null
  let readAt = Number.NEGATIVE_INFINITY
  const texts = new Map<string, { revision: number; text: string }>()

  const list = () => {
    if (index && now() - readAt < LIBRARY_REFRESH_MS) return index
    readAt = now()
    const asked = api
      .call('specs.contracts.ofProject', { params: { orgId, projectId } })
      .then(({ items }) => new Map(items.map((c) => [contractPath(c.specSlug, c.name), { id: c.id, revision: c.revision }])))
    index = asked
    asked.catch(() => {
      if (index === asked) index = null
    })
    return asked
  }

  return {
    async read(paths, most = MAX_REACHED_FILES) {
      const known = await list()
      const found = paths.flatMap((path) => {
        const contract = known.get(path)
        return contract ? [{ path, ...contract }] : []
      })
      if (found.length > most) throw new TooManyReferences()
      return Promise.all(
        found.map(async ({ path, id, revision }): Promise<[string, string]> => {
          const kept = texts.get(id)
          if (kept?.revision === revision) return [path, kept.text]
          const document = await api.call('specs.document.get', { params: { orgId, documentId: id } })
          texts.set(id, { revision, text: document.markdown })
          return [path, document.markdown]
        }),
      )
    },
    forget() {
      readAt = Number.NEGATIVE_INFINITY
    },
  }
}

export interface WithReferences<T extends ContractTask> {
  result: ContractTaskResult<T>
  others: ContractTexts['others']
}

/** Runs `task` with every contract it reaches; undefined when a newer one took its place. */
export async function runWithReferences<T extends Extract<ContractTask, { task: 'check' | 'outline' }>>(
  client: ContractClient,
  library: ContractLibrary,
  task: T,
  lane?: string,
): Promise<WithReferences<T> | undefined> {
  let others = [...task.others]
  const asked = new Set<string>()
  for (;;) {
    const result = await client.run({ ...task, others }, lane)
    if (result === undefined) return undefined
    const wanted = (result as { missing: string[] }).missing.filter((path) => !asked.has(path))
    if (wanted.length === 0) return { result, others }
    for (const path of wanted) asked.add(path)
    // those the project does not have do not count: the check names them, however many there are
    const read = await library.read(wanted, MAX_REACHED_FILES - others.length)
    if (read.length === 0) return { result, others }
    others = [...others, ...read]
    if (others.reduce((sum, [, text]) => sum + text.length, 0) > MAX_REACHED_CHARS) throw new TooManyReferences()
  }
}
