/**
 * The terms agreed for a project (DSI-4, docs/specs/terms.md) as its open documents use them: the checks' hints
 * (`checks/runner.ts`) and the thin underline of the reading view (`useTermMeanings.ts`). One read serves both, kept
 * for {@link TERMS_REFRESH_MS}; a change made in the Terms tab of the project's settings is read again at once
 * (`forgetProjectTerms`).
 *
 * Nobody waits on a list that cannot be read: a refusal (no right to read the project, the kill switch off) is an
 * empty list, and any other failure keeps the last one.
 */
import type { SpecTerm } from '@nexgile/platform-client'
import { effectiveTerms, type Term } from '@nexgile/spec-model/terms'
import { codeOf, statusOf } from '../../shell/errors'
import type { SpecsClient } from '../hooks/useSpecsProject'

/** A project's terms are read again when a document needs them and this much time has passed. */
export const TERMS_REFRESH_MS = 30_000

/** The list the server answered: what the checks and the underline use, the project's own words first. */
export function agreedTerms(items: readonly SpecTerm[]): Term[] {
  const agreed = items.filter((item) => item.state === 'agreed')
  const own = agreed.filter((item) => item.scope === 'project')
  const base = agreed.filter((item) => item.scope === 'organisation')
  return effectiveTerms(base, own).map(({ id, term, meaning, allowed, avoid, exceptions, codeName, language }) => ({ id, term, meaning, allowed, avoid, exceptions, codeName, language }))
}

interface Entry {
  at: number
  terms: readonly Term[]
  loading: Promise<readonly Term[]> | null
}

const NONE: readonly Term[] = Object.freeze([])
let entries = new WeakMap<SpecsClient, Map<string, Entry>>()

/** The project's agreed terms, read again when the last read is older than `refreshMs`. Never throws. */
export function projectTerms(api: SpecsClient, orgId: string, projectId: string, opts: { now?: () => number; refreshMs?: number } = {}): Promise<readonly Term[]> {
  const now = opts.now ?? Date.now
  let projects = entries.get(api)
  if (!projects) entries.set(api, (projects = new Map()))
  const key = `${orgId}/${projectId}`
  const known = projects.get(key)
  if (known?.loading) return known.loading
  if (known && now() - known.at < (opts.refreshMs ?? TERMS_REFRESH_MS)) return Promise.resolve(known.terms)
  const entry: Entry = { at: now(), terms: known?.terms ?? NONE, loading: null }
  projects.set(key, entry)
  entry.loading = (async () => {
    try {
      const answer = await api.call('specs.terms.list', { params: { orgId, projectId } })
      entry.terms = answer.enabled ? agreedTerms(answer.items) : NONE
    } catch (error) {
      const status = statusOf(error)
      if (status === 403 || status === 404 || codeOf(error) === 'feature_disabled') entry.terms = NONE
    } finally {
      entry.loading = null
    }
    return entry.terms
  })()
  return entry.loading
}

/** The next document that needs a list reads it again: a term was added, changed or deleted here. */
export function forgetProjectTerms(): void {
  entries = new WeakMap()
}
