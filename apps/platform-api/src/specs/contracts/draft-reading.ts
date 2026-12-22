/**
 * A contract the chat's agent proposes, read (DSI-1): its errors, its routes with the requirements each is for, and what
 * it needs before a person sees it. The worker (worker.ts) reads one on its thread, the skill harness
 * (test/skill-harness) where it runs; the rules are the same ones here.
 */
import { findSecretsInContent } from '@nexgile/shared/artifacts/secret-check'
import { checkContract } from '@nexgile/spec-model/contracts/check'
import type { ContractFormat } from '@nexgile/spec-model/contracts/files'
import { withRequirements } from '@nexgile/spec-model/contracts/requirements'
import { contractOutline } from '@nexgile/spec-model/contracts/view'

/** A contract with the other contracts it reaches, each by its path. */
export interface ContractInput {
  path: string
  text: string
  others: Array<[path: string, text: string]>
}

export interface ContractDraft {
  /** The text with the requirements written into it. */
  text: string
  format: ContractFormat | null
  title: string
  errors: Array<{ line: number; message: string }>
  /** How many errors there are in all. */
  errorCount: number
  routes: Array<{ id: string; requirements: string[] }>
  routeCount: number
  /** Routes of `requirements` that the file does not have, and those whose requirements could not be written into it. */
  unknown: string[]
  skipped: string[]
  /** The text holds something that looks like a credential. */
  secret: boolean
}

/** The errors a draft lists. */
const DRAFT_ERRORS = 20

/** Reads `contract` with `requirements` (by route) written into it first. */
export function readContractDraft(contract: ContractInput, requirements: ReadonlyArray<[route: string, requirements: string[]]> = []): ContractDraft {
  const others = new Map(contract.others)
  const written = withRequirements(contract.path, contract.text, new Map(requirements), others)
  const { source, problems, omitted } = checkContract(contract.path, written.text, others)
  const errors = problems.filter((p) => p.severity === 'error')
  const outline = contractOutline(contract.path, source, others)
  return {
    text: written.text,
    format: source.format,
    title: outline?.title ?? '',
    errors: errors.slice(0, DRAFT_ERRORS).map(({ line, message }) => ({ line, message })),
    errorCount: errors.length + omitted,
    routes: (outline?.routes ?? []).map(({ id, requirements }) => ({ id, requirements })),
    routeCount: (outline?.routes.length ?? 0) + (outline?.omitted ?? 0),
    unknown: written.unknown,
    skipped: written.skipped,
    secret: findSecretsInContent(written.text).length > 0,
  }
}

/** `items` as one text of at most `max` characters, with how many were left out. */
export function listed(items: readonly string[], max: number, more: number = 0): string {
  const taken: string[] = []
  let length = 0
  for (const item of items) {
    if (length + item.length > max) break
    taken.push(item)
    length += item.length + 2
  }
  const left = items.length - taken.length + more
  return `${taken.join('; ')}${left > 0 ? `${taken.length > 0 ? '; and ' : ''}${left} more` : ''}`
}

/** The criteria a route may name: a criterion's id (`1.2`), or its requirement's number (`1`). */
export function knownRequirements(criteria: Iterable<string>): Set<string> {
  const known = new Set<string>()
  for (const id of criteria) {
    known.add(id)
    const requirement = id.split('.')[0]!
    if (requirement !== id) known.add(requirement)
  }
  return known
}

/** The routes that name a requirement the spec does not have, each with it. */
export const strangers = (routes: ReadonlyArray<{ id: string; requirements: string[] }>, known: ReadonlySet<string>): string[] =>
  routes.flatMap((r) => {
    const names = r.requirements.filter((id) => !known.has(id))
    return names.length > 0 ? [`${r.id} (${names.join(', ')})`] : []
  })

/** The routes that name none, when the spec has criteria to name. */
export const routesWithout = (draft: Pick<ContractDraft, 'routes'>, known: ReadonlySet<string>): string[] => (known.size === 0 ? [] : draft.routes.filter((r) => r.requirements.length === 0).map((r) => r.id))

/** Why a contract an agent drafted is not proposed, as it is told (`secret_found` or `invalid_input`), or null. */
export function draftRefusal(draft: ContractDraft, known: ReadonlySet<string>): { code: 'secret_found' | 'invalid_input'; message: string } | null {
  if (draft.secret) return { code: 'secret_found', message: SECRET_IN_CONTRACT }
  const invalid = (message: string) => ({ code: 'invalid_input' as const, message })
  if (draft.errorCount > 0) {
    const problems = draft.errors.map((e) => `line ${e.line}: ${e.message}`)
    const [errors, them] = draft.errorCount === 1 ? ['error', 'it'] : ['errors', 'them']
    return invalid(`text: the file has ${draft.errorCount} ${errors}; correct ${them} and propose it again. ${listed(problems, 700, draft.errorCount - problems.length)}`)
  }
  if (draft.routeCount === 0) return invalid('text: the file describes no route. Draft the routes the requirements need.')
  if (known.size === 0) return null
  const wrong = strangers(draft.routes, known)
  if (wrong.length > 0) return invalid(`x-requirements: the spec has no such acceptance criterion: ${listed(wrong, 600)}. Use the ids of its requirements (1.2).`)
  const without = routesWithout(draft, known)
  if (without.length > 0) return invalid(`x-requirements: these routes name no acceptance criterion: ${listed(without, 700)}. Give each route the ids of the criteria it is for, and leave out a route no requirement asks for.`)
  return null
}

/** What the agent is told about a file that looks like it holds a credential. */
export const SECRET_IN_CONTRACT = 'The file looks like it holds a credential, so it was not proposed: leave keys, tokens and passwords out of it, examples too.'
