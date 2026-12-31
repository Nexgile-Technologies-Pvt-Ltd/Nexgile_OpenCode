/**
 * What was tried how, when and with which version (RDY-4). The command writes it down after a whole check without a difference, and the guide, the
 * Console and Studio say it from here, so nobody has to believe a word that a person wrote.
 */
import type { PROOF_KINDS, ProofKind, ProofReport } from './results.ts'
import given from './tried.json' with { type: 'json' }

/** `real_account`: the service as a company uses it. `program`: the same program on one machine. `made_up`: our copy of a service that is only in the cloud. */
export const TRIED_WITH = ['real_account', 'program', 'made_up'] as const
export type TriedWith = (typeof TRIED_WITH)[number]

export interface Tried {
  kind: ProofKind
  system: string
  title: string
  with: TriedWith
  /** `2027-01-04` */
  on: string
  version: string | null
  works: number
  /** What was not tried, by the name of its step. */
  without: string[]
}
/** Those that a table shows one under the other. */
const ORDER: readonly (typeof PROOF_KINDS)[number][] = ['database', 'index', 'model', 'cloud-check']
export const inOrder = (all: readonly Tried[]): Tried[] =>
  all.toSorted((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || (a.title < b.title ? -1 : a.title > b.title ? 1 : TRIED_WITH.indexOf(a.with) - TRIED_WITH.indexOf(b.with)))

export const TRIED: readonly Tried[] = given as Tried[]

/** The best that is known of one: a real account says more than its copy. Null: nobody has tried it. */
export const triedOf = (kind: ProofKind, system: string, all: readonly Tried[] = TRIED): Tried | null => {
  const some = all.filter((one) => one.kind === kind && one.system === system)
  return TRIED_WITH.map((how) => some.find((one) => one.with === how)).find((one) => one !== undefined) ?? null
}

/** Null: this check says too little to be written down, because it was stopped, was only a part or found something that is not as it should be. */
export function triedBy({ kind, system, title, day, version, results, isStopped, left }: ProofReport, how: TriedWith): Tried | null {
  if (isStopped || left.length > 0 || results.some(({ state }) => state === 'differs' || state === 'refused')) return null
  if (results.some(({ why }) => why === 'sign_in' || why === 'busy' || why === 'away')) return null
  const without = [...new Set(results.filter(({ state }) => state === 'not_tried').map(({ step, about }) => (about === null ? step : `${step} ${about}`)))]
  return { kind, system, title, with: how, on: day, version, works: results.filter(({ state }) => state === 'works').length, without }
}
/** One line for each kind, system and way. The newer one stays. */
export const withTried = (all: readonly Tried[], one: Tried): Tried[] => inOrder([...all.filter((other) => other.kind !== one.kind || other.system !== one.system || other.with !== one.with), one])
