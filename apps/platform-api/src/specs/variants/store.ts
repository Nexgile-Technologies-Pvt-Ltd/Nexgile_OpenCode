/**
 * The variants of a project (SCP-10, docs/specs/variants.md): the list, and the text of one variant for whoever reads or
 * exports a document. What holds for which variant is in the documents alone (`@nexgile/spec-model/variant-marks`), so
 * nothing here is changed when a rule is.
 *
 * A change of the list writes one `specs.variants.changed` event with counts, never a name or a code: a variant can be a
 * customer.
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecVariantMark, SpecVariants, SpecVariantDimension } from '@nexgile/platform-client'
import { documentLanguage, type SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { holdsFor, variantKey, VariantIndex, type ProjectVariants, type Variant, type VariantMark } from '@nexgile/spec-model/variant-marks'
import { hasVariantMarks, variantView, type VariantView } from '@nexgile/spec-model/variant-view'
import { ApiError } from '../../http/errors.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { touchProject, type SpecsChangeActor, type SpecsContext } from '../store.ts'

interface VariantsRow {
  dimensions: SpecVariantDimension[]
  version: number
}

const NONE: VariantsRow = { dimensions: [], version: 0 }

/** The project's list; empty for a project without one, and for somebody who has only a part of the project. */
export async function projectVariants(tx: OrgTx, projectId: string): Promise<VariantsRow> {
  const [row] = await tx.named('specs.variants.get')<VariantsRow>`select dimensions, version from spec_project_variants where org_id = ${tx.orgId} and project_id = ${projectId}`
  return row ?? NONE
}

const tidy = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ').trim()

/** The whole list in place of the one that is there. 409 `version_conflict` with the list as it is now. */
export async function putVariants(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, given: readonly SpecVariantDimension[], version: number): Promise<VariantsRow> {
  await tx.named('specs.variants.lock')`select pg_advisory_xact_lock(hashtextextended(${`spec_project_variants:${projectId}`}, 0))`
  const before = await projectVariants(tx, projectId)
  const dimensions = given.map((d) => ({ name: tidy(d.name), variants: d.variants.map((v) => ({ code: tidy(v.code), name: tidy(v.name) })) }))
  if (Bun.deepEquals(before.dimensions, dimensions)) return before
  if (before.version !== version) {
    const current: Omit<SpecVariants, 'enabled'> = before
    throw new ApiError('version_conflict', 'Somebody changed the variants meanwhile: look at the list again.', { details: { current } })
  }
  const at = new Date(ctx.now())
  await tx.named('specs.variants.put')`
    insert into spec_project_variants (org_id, project_id, dimensions, version, created_at, updated_at) values (${tx.orgId}, ${projectId}, (${{ v: dimensions }}::jsonb) -> 'v', 1, ${at}, ${at})
    on conflict (org_id, project_id) do update set dimensions = excluded.dimensions, version = spec_project_variants.version + 1, updated_at = excluded.updated_at`
  await recordSpecsEvent(tx, ctx, {
    projectId,
    objectType: 'spec_project',
    objectId: projectId,
    eventType: 'variants.changed',
    ...eventActor(actor),
    meta: actor.meta,
    verb: 'specs.variants.changed',
    data: { project_id: projectId, dimensions: dimensions.length, variants: dimensions.reduce((n, d) => n + d.variants.length, 0) },
  })
  await touchProject(tx, projectId, at)
  return projectVariants(tx, projectId)
}

// ---- one variant ----

/** The variant that a request names, with its texts. */
export interface ChosenVariant {
  variants: ProjectVariants
  /** As the project writes them, in its order. */
  codes: string[]
  /** `Germany · Professional`. */
  name: string
  text(markdown: string, kind: string, options?: { forOthers?: boolean }): VariantView
}

/** The variant that something with a name of its own is for, a fork or a place: the one with this name, else the one with this code. */
export function variantCalled(variants: ProjectVariants, name: string): Variant | null {
  const all = variants.flatMap((d) => d.variants)
  const key = variantKey(name)
  return all.find((v) => variantKey(v.name) === key) ?? all.find((v) => variantKey(v.code) === key) ?? null
}

const unknown = (path: string) =>
  new ApiError('validation_failed', 'The project has no such variant.', { details: [{ path, code: 'custom', message: 'must be variants of the project, at most one of each dimension' }] })

export function chooseVariant(variants: ProjectVariants, codes: readonly string[], path: string): ChosenVariant {
  const index = new VariantIndex(variants)
  if (codes.length === 0 || !index.chosen(codes)) throw unknown(path)
  const mine = index.inOrder(codes)
  return {
    variants,
    codes: mine,
    name: mine.map((code) => index.find(code)!.variant.name).join(' · '),
    text: (markdown, kind, options = {}) => variantView(markdown, kind, variants, mine, { language: languageOf(markdown), ...options })!,
  }
}

/** `Germany (DE) · Professional (PRO)`: for a variant that something was made for, also one the project no longer has. */
export function variantWords(variants: ProjectVariants, codes: readonly string[]): string {
  const index = new VariantIndex(variants)
  return codes.map((code) => (index.find(code) ? `${index.find(code)!.variant.name} (${code})` : code)).join(' · ')
}

/** `requirements.md` as `requirements-de-pro.md`: with the codes a file name can have everywhere. */
export function variantFileName(name: string, variant: Pick<ChosenVariant, 'codes'> | null): string {
  const codes = (variant?.codes ?? []).filter((code) => /^[\p{L}\p{M}\p{N}._-]+$/u.test(code)).map((code) => `-${code.toLowerCase()}`)
  return name.replace(/(\.[a-z]+)?$/, (extension) => `${codes.join('')}${extension}`)
}

/** The variant that `codes` name in the project: 400 for one it does not have. */
export const chosenVariant = async (tx: OrgTx, projectId: string, codes: readonly string[], path: string): Promise<ChosenVariant> => chooseVariant((await projectVariants(tx, projectId)).dimensions, codes, path)

/** Whether something with this mark is for the variant; one that may be, too. */
export const isFor = (mark: VariantMark | null, { variants, codes }: Pick<ChosenVariant, 'variants' | 'codes'>): boolean => {
  const index = new VariantIndex(variants)
  return holdsFor(mark ?? undefined, index, index.chosen(codes)!) !== 'no'
}

/** Only the words of a text with marks are looked at: every other one is given back as it is. */
const languageOf = (markdown: string): SpecLanguage => (hasVariantMarks(markdown) ? documentLanguage(markdown, markdown.split('\n')).language : 'en')

/** A mark as it is kept: the codes as the project writes them. 400 for one it does not have. */
export async function markOf(tx: OrgTx, projectId: string, mark: SpecVariantMark | VariantMark, path: string): Promise<SpecVariantMark> {
  const index = new VariantIndex((await projectVariants(tx, projectId)).dimensions)
  if (mark.codes.some((code) => !index.find(code))) throw unknown(path)
  return { kind: mark.kind, codes: index.inOrder(mark.codes) }
}
