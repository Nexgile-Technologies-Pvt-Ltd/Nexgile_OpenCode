/**
 * The catalogue of quality targets as the organisation has it (SCP-5, docs/specs/quality-targets.md): the product's
 * entries with what its Owners and Admins changed. One read serves the dialog of every document, kept for
 * {@link QUALITY_REFRESH_MS}; a change made on the organisation's page is read again at once (`forgetQuality`).
 */
import { organisationCatalogue, type OrgQualityEntry } from '@nexgile/spec-model/quality-entries'
import type { SpecsClient } from '../hooks/useSpecsProject'

export const QUALITY_REFRESH_MS = 30_000

export interface OrganisationQuality {
  /** False while `specs.quality_targets` is off. */
  enabled: boolean
  entries: readonly OrgQualityEntry[]
}

interface Entry {
  at: number
  value: Promise<OrganisationQuality>
}

let entries = new WeakMap<object, Map<string, Entry>>()

/** The organisation's entries; a read that failed is not kept. */
export function organisationQuality(api: Pick<SpecsClient, 'call'>, orgId: string, opts: { now?: () => number } = {}): Promise<OrganisationQuality> {
  const now = opts.now ?? Date.now
  let orgs = entries.get(api)
  if (!orgs) entries.set(api, (orgs = new Map()))
  const known = orgs.get(orgId)
  if (known && now() - known.at < QUALITY_REFRESH_MS) return known.value
  const value = api.call('specs.quality.list', { params: { orgId } }).then((answer): OrganisationQuality => ({ enabled: answer.enabled, entries: organisationCatalogue(answer.items) }))
  const entry: Entry = { at: now(), value }
  orgs.set(orgId, entry)
  value.catch(() => {
    if (orgs.get(orgId) === entry) orgs.delete(orgId)
  })
  return value
}

/** The next dialog reads the entries again: one was changed here. */
export function forgetQuality(): void {
  entries = new WeakMap()
}
