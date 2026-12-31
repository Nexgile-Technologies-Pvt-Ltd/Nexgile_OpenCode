/**
 * The General page's rules (WEB-07 step 2), apart from the page so they are unit-tested:
 *
 * - What the person may do: rename and change the slug with `org.update` (owners and admins; others see both read
 *   only), transfer ownership and delete with `org.transfer` and `org.delete` (owners), leave as every member.
 * - The fields use WEB-03's rules of the organisation form (`checkName`, `checkSlug`), and only what changed is sent.
 * - The words of a refusal, under the field it belongs to (`slug_taken`, a reserved slug).
 * - After a delete, `/welcome` says so (`deleted-notice.ts`).
 */
import { memberAllows, type MemberStanding } from '@nexgile/platform-client'
import { checkName, checkSlug, slugTakenProblem, type NameFault, type SlugFault } from '../../pages/create-org'
import { settingsProblem, type SettingsProblem } from '../settings-errors'

export interface GeneralControls {
  canEdit: boolean
  canTransfer: boolean
  canDelete: boolean
  canLeave: boolean
}

/**
 * What the General page offers somebody. A personal space (ADR 0014) offers none of it: it keeps its name and URL name,
 * has nobody to hand it to, and its one member neither leaves it nor deletes it (it goes with their account).
 */
export function generalControls(who: MemberStanding, personal = false): GeneralControls {
  if (personal) return { canEdit: false, canTransfer: false, canDelete: false, canLeave: false }
  return {
    canEdit: memberAllows(who, 'org.update'),
    canTransfer: memberAllows(who, 'org.transfer'),
    canDelete: memberAllows(who, 'org.delete'),
    canLeave: memberAllows(who, 'member.leave'),
  }
}

export interface GeneralFaults {
  name?: NameFault
  slug?: SlugFault
}

export type GeneralUpdate = { name?: string; slug?: string }

/** The faults of the typed name and slug, and the body of `orgs.update` with only what changed (null: nothing). */
export function checkGeneral(values: { name: string; slug: string }, saved: { name: string; slug: string }): { faults: GeneralFaults; body: GeneralUpdate | null } {
  const faults: GeneralFaults = {}
  const nameFault = checkName(values.name)
  const slugFault = checkSlug(values.slug)
  if (nameFault) faults.name = nameFault
  if (slugFault) faults.slug = slugFault
  const body: GeneralUpdate = {}
  if (values.name.trim() !== saved.name) body.name = values.name.trim()
  if (values.slug !== saved.slug) body.slug = values.slug
  return { faults, body: Object.keys(body).length > 0 ? body : null }
}

export interface GeneralProblem extends SettingsProblem {
  field?: 'name' | 'slug'
  /** Beside the taken URL name: one that is free. */
  freeSlug?: string
}

/** The words for a refused save, transfer or leave. */
export function generalProblem(error: unknown): GeneralProblem {
  const problem: GeneralProblem = settingsProblem(error)
  if (problem.key === 'web.orgs.create.slugTaken') return { ...problem, ...slugTakenProblem(error) }
  if (problem.key === 'web.settings.invalid') {
    // A reserved slug such as `api`: the server's 400, or the client's own schema check before sending
    if (problem.fields?.includes('slug')) return { key: 'web.orgs.create.slugReserved', field: 'slug' }
    if (problem.fields?.includes('name')) return { key: 'web.orgs.create.nameInvalid', field: 'name' }
  }
  return problem
}
