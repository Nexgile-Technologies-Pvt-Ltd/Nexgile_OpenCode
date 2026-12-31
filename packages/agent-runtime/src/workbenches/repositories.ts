/**
 * What the Runtime knows of the Git repositories on a workbench (TOL-5, docs/agents/repositories.md): where each one lies, which commits the server itself has
 * given, what was pushed, and what the server says of it. The box tells where the agent stands, and what comes from it is a claim: only the door of the
 * service and the server itself say what is known there.
 */
import { durationMs, USUAL_TRIES_OF_CHECKS, USUAL_WAIT_FOR_CHECKS, type Workbench } from '@nexgile/agent-spec/schema'
import type { RepositoryState as StateOfOutput } from '@nexgile/agent-spec/workbenches'
import type { BenchNet, Json, JsonObject } from '../contracts/index.ts'
import { canonicalJson } from '../ledger/key.ts'
import { CannotDecrypt, decrypt, encrypt } from '../record/index.ts'
import { type AreaTx, type BenchRepositoryRow, type ChecksNow, listRepositories, type RepositoryState, saveRepository } from '../store/index.ts'
import type { BenchPlace, RepositoryOfWork } from './work.ts'

export interface BenchRepository {
  step: string
  /** Its place among those of the workbench, from 1 on. */
  number: number
  state: RepositoryState
  checks: ChecksNow
  /** As the package calls it. */
  connection: string
  /** The connection of the area that the agent has for it. Null: nobody gave it one, or not any more. */
  account: string | null
  repository: string
  /** In `/work`. */
  folder: string
  /** How the package calls its branch. Null: the agent finds a name. */
  own: string | null
  /** The branch from which the work begins, and into which its pull request goes. Null: the main one, which nobody has asked for yet. */
  into: string | null
  /** The commit with which the work began. */
  base: string | null
  /** What the server itself has given, the newest last. */
  known: Array<{ commit: string; branch: string }>
  /** The last commit that the box has said of it. */
  head: string | null
  /** The branch of the agent on the server, and its last commit there. */
  branch: string | null
  pushed: string | null
  pullRequest: string | null
  address: string | null
  /** To this commit belongs what `checks` says. */
  checked: string | null
  /** So many pushes were repairs of a red check. */
  tries: number
  /** Comments that the agent has read, or has written itself. */
  comments: string[]
  /** Since then somebody waits for the checks of the last push. */
  waitsSince: string | null
  /** Why it could not be fetched or pushed. */
  why: string | null
}
type Held = Omit<BenchRepository, 'step' | 'number' | 'state' | 'checks'>

/** More commits of one branch come only when somebody fetches again and again, and the first ones are not needed then. */
const MOST_KNOWN = 200

const placeOf = ({ areaId, runId, step }: BenchPlace, number: number): string => `workbench-repository ${canonicalJson([areaId, runId, step, number])}`

/** Of one workbench, or of all of a run. Without the key of the case, nobody knows them. */
export async function repositoriesOf(tx: AreaTx, { areaId, runId, step }: Omit<BenchPlace, 'step'> & { step?: string }, caseKey: Uint8Array | null): Promise<BenchRepository[]> {
  if (caseKey === null) return []
  const rows = await listRepositories(tx, { runId, ...(step !== undefined && { step }) })
  return rows.flatMap((row) => {
    const held = opened({ areaId, runId, step: row.step }, row, caseKey)
    return held === null ? [] : [{ step: row.step, number: row.number, state: row.state, checks: row.checks, ...held }]
  })
}
export async function keepRepository(tx: AreaTx, { areaId, runId }: Omit<BenchPlace, 'step'>, { step, number, state, checks, ...held }: BenchRepository, caseKey: Uint8Array): Promise<void> {
  const at = { areaId, runId, step }
  const holds = encrypt(caseKey, placeOf(at, number), new TextEncoder().encode(JSON.stringify({ ...held, known: held.known.slice(-MOST_KNOWN) } satisfies Held)))
  await saveRepository(tx, { runId, step, number, state, checks, holds })
}
function opened(at: BenchPlace, { number, holds }: BenchRepositoryRow, caseKey: Uint8Array): Held | null {
  try {
    return JSON.parse(new TextDecoder().decode(decrypt(caseKey, placeOf(at, number), holds))) as Held
  } catch (error) {
    if (error instanceof CannotDecrypt) return null
    throw error
  }
}

/** The rows with which a workbench begins. One that goes again keeps what is there, and tries once more to fetch what it could not. */
export async function beginRepositories(tx: AreaTx, at: BenchPlace, named: readonly RepositoryOfWork[], caseKey: Uint8Array): Promise<void> {
  const before = await repositoriesOf(tx, at, caseKey)
  const taken = new Set(before.map(({ folder }) => folder.toLowerCase()).concat('given'))
  let number = Math.max(0, ...before.map((one) => one.number))
  for (const { connection, repository, from, branch } of named) {
    const there = before.find((one) => one.connection === connection && one.repository === repository)
    if (there) {
      if (there.state === 'failed' && there.base === null) await keepRepository(tx, at, { ...there, state: 'waiting', why: null }, caseKey)
      continue
    }
    const fresh: BenchRepository = {
      step: at.step, number: ++number, state: 'waiting', checks: 'not_asked', connection, account: null, repository, folder: folderFor(repository, taken), own: branch, into: from, base: null, known: [], head: null, branch: null, pushed: null, pullRequest: null, address: null,
      checked: null, tries: 0, comments: [], waitsSince: null, why: null,
    }
    await keepRepository(tx, at, fresh, caseKey)
  }
}
/** The folder has the name of the repository. Two with the same name have that of their owner before it. */
export function folderFor(repository: string, taken: Set<string>): string {
  const parts = repository.split('/').map((part) => part.normalize('NFKD').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, ''))
  const plain = parts.at(-1) || 'repository'
  const wide = parts.filter((one) => one !== '').join('-') || plain
  let own = taken.has(plain.toLowerCase()) ? wide : plain
  for (let nth = 2; taken.has(own.toLowerCase()); nth++) own = `${wide}-${nth}`
  taken.add(own.toLowerCase())
  return own
}

/** The place of a repository behind the door of the box. */
export const pathOf = ({ connection, repository }: Pick<BenchRepository, 'connection' | 'repository'>): string => `${connection}/${repository}`

/** What an agent calls each of them. Two servers can have one of the same name. */
export const namesOf = (all: ReadonlyArray<Pick<RepositoryOfWork, 'connection' | 'repository'>>): string[] => all.map((one) => (all.filter(({ repository }) => repository === one.repository).length === 1 ? one.repository : pathOf(one)))
/** The one that it means. `name`: null when there is only one. Its folder says it too. */
export function meant<One extends { connection: string; repository: string; folder: string }>(all: readonly One[], name: string | null): One | null {
  const names = namesOf(all)
  return all.find((one, nth) => (name === null ? all.length === 1 : names[nth] === name || one.folder === name)) ?? null
}

/** What the door has heard since: from the server, and not from the box. True: there was something. */
export function hears(one: BenchRepository, net: readonly BenchNet[]): boolean {
  let isNew = false
  for (const told of net) {
    if (told.kind !== 'fetched' || told.repository !== pathOf(one)) continue
    for (const { commit, branch } of told.commits) {
      if (one.known.some((known) => known.commit === commit && known.branch === branch)) continue
      one.known.push({ commit, branch })
      isNew = true
    }
  }
  return isNew
}
/** The newest commit that is known of the branch into which the pull request goes. */
export const lastOf = ({ known }: BenchRepository, branch: string | null): string | null => known.findLast((one) => one.branch === branch)?.commit ?? null

/** Nothing of a repository is lost: while it is only on its way to people, its state says what is there. */
export function stateAfter(one: BenchRepository): RepositoryState {
  if (one.state === 'waiting' || one.state === 'open' || one.state === 'pushed' || one.state === 'failed') return one.state
  return one.head !== null && one.head !== one.base ? 'changed' : one.state
}

/** The commit on which its folder stands, when it is a new one that is not on the server. Null: there is none, or nobody has heard of it. */
export const unsentOf = ({ head, base, pushed, known }: Pick<BenchRepository, 'head' | 'base' | 'pushed' | 'known'>): string | null =>
  head === null || head === base || head === pushed || known.some(({ commit }) => commit === head) ? null : head

/** What the package says of the checks. */
export const checksOf = ({ checks }: Pick<Workbench, 'checks'>): { withinMs: number; tries: number } => ({ withinMs: durationMs(checks?.within ?? USUAL_WAIT_FOR_CHECKS)!, tries: checks?.tries ?? USUAL_TRIES_OF_CHECKS })

/** What the step gives of each (`outputOfWorkbench`). */
export const outputOf = (all: readonly BenchRepository[]): Json => all.map((one): JsonObject => ({
  repository: one.repository, state: (one.state === 'waiting' ? 'unchanged' : one.state) satisfies StateOfOutput, checks: one.checks,
  ...(one.branch !== null && { branch: one.branch }), ...(one.pushed !== null && { commit: one.pushed }), ...(one.pullRequest !== null && { pull_request: one.pullRequest }), ...(one.address !== null && { address: one.address }), ...(one.why !== null && { why: one.why }),
}))
