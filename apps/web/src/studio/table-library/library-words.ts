/** The words of the library of decision tables (FLW-4, docs/agents/decision-tables.md), without React: what is different, whom it finds, and why something was refused. */
import type { TFunction } from 'i18next'
import { differenceOf } from '@nexgile/agent-spec/library'
import type { Rule } from '@nexgile/agent-spec/schema'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioDecisionTableInfo } from '@nexgile/platform-client'
import { formatNumber, lowerCase } from '../../format'
import { codeOf, detailNumber, detailString, reasonOf, statusOf } from '../../shell/errors'
import { studioProblem, type StudioProblem } from '../studio-errors'

/** What a version of the library, or a copy of it, says. The service has read it with the package format before. */
export const ruleOf = (file: Readonly<Record<string, unknown>>): Rule => file as unknown as Rule

/** An account can have no name. */
export const ownerWords = (t: TFunction, { owner }: Pick<StudioDecisionTableInfo, 'owner'>): string =>
  owner === null ? t('studio.tableLibrary.owner.nobody') : 'role' in owner ? t('studio.tableLibrary.owner.role', { role: written(owner.role) }) : t('studio.tableLibrary.owner.person', { name: written(owner.person.name || t('studio.changes.maker.nobody')) })

const counted = (count: number) => ({ count, number: formatNumber(count) })
/** "1 row changed. 2 rows are new." Empty when both say the same. */
export function differenceWords(t: TFunction, before: Rule, after: Rule): string {
  const { rows, columns, fits, otherwise, variants, words } = differenceOf(before, after)
  return [
    ...(rows.changed > 0 ? [t('studio.tableLibrary.difference.rowsChanged', counted(rows.changed))] : []),
    ...(rows.added > 0 ? [t('studio.tableLibrary.difference.rowsAdded', counted(rows.added))] : []),
    ...(rows.removed > 0 ? [t('studio.tableLibrary.difference.rowsRemoved', counted(rows.removed))] : []),
    ...(rows.moved ? [t('studio.tableLibrary.difference.moved')] : []),
    ...(columns.changed > 0 ? [t('studio.tableLibrary.difference.columnsChanged', counted(columns.changed))] : []),
    ...(columns.added > 0 ? [t('studio.tableLibrary.difference.columnsAdded', counted(columns.added))] : []),
    ...(columns.removed > 0 ? [t('studio.tableLibrary.difference.columnsRemoved', counted(columns.removed))] : []),
    ...(fits ? [t('studio.tableLibrary.difference.fits')] : []),
    ...(otherwise ? [t('studio.tableLibrary.difference.otherwise')] : []),
    ...(variants.chosen ? [t('studio.tableLibrary.difference.variantsChosen')] : []),
    ...(variants.changed > 0 ? [t('studio.tableLibrary.difference.variantsChanged', counted(variants.changed))] : []),
    ...(variants.added > 0 ? [t('studio.tableLibrary.difference.variantsAdded', counted(variants.added))] : []),
    ...(variants.removed > 0 ? [t('studio.tableLibrary.difference.variantsRemoved', counted(variants.removed))] : []),
    ...(words ? [t('studio.tableLibrary.difference.words')] : []),
  ].join(' ')
}

/** Every word must be there: in the title, the name, the description or the name of who answers for it. */
export function finds(words: string, { title, name, about, owner }: StudioDecisionTableInfo): boolean {
  const plain = (text: string) => lowerCase(text.normalize('NFKC'))
  const all = plain([title, name, about, owner === null ? '' : 'role' in owner ? owner.role : (owner.person.name ?? '')].join(' '))
  return plain(words).split(/\s+/).every((word) => all.includes(word))
}

export interface LibraryProblem extends StudioProblem {
  isRefusal?: true
}
const REASONS: Readonly<Record<string, string>> = {
  newer_version: 'studio.tableLibrary.refused.newerVersion', newer_table: 'studio.tableLibrary.refused.newerTable', older_copy: 'studio.tableLibrary.refused.olderCopy', decided: 'studio.tableLibrary.refused.decided', own_work: 'studio.tableLibrary.refused.ownWork',
  not_approved: 'studio.tableLibrary.refused.notApproved', broken_rule: 'studio.tableLibrary.refused.broken', no_rule: 'studio.tableLibrary.refused.noRule', no_member: 'studio.tableLibrary.refused.noMember', secret: 'studio.tableLibrary.refused.secret',
  table: 'studio.tableLibrary.refused.mistake', too_long: 'studio.tableLibrary.refused.tooLong', name_taken: 'studio.tableLibrary.refused.nameTaken', other_name: 'studio.tableLibrary.refused.otherName', same_place_changed: 'studio.tableLibrary.refused.samePlace',
}
const LIMITS: Readonly<Record<string, string>> = { studio_decision_tables: 'studio.tableLibrary.refused.tooMany', studio_decision_table_versions: 'studio.tableLibrary.refused.tooManyVersions', studio_package_rules: 'studio.tableLibrary.refused.tooManyRules' }

export function libraryProblem(_t: TFunction | null, error: unknown): LibraryProblem {
  const reason = REASONS[reasonOf(error) ?? '']
  if (reason) return { key: reason, values: { name: detailString(error, 'name') ?? '', version: formatNumber(detailNumber(error, 'version') ?? 0) }, isRefusal: true }
  const limit = codeOf(error) === 'limit_reached' ? LIMITS[detailString(error, 'limit') ?? ''] : undefined
  if (limit) return { key: limit, values: { max: formatNumber(detailNumber(error, 'max') ?? 0) }, isRefusal: true }
  if (codeOf(error) === 'not_found' || statusOf(error) === 404) return { key: 'studio.tableLibrary.refused.gone', isRefusal: true }
  return studioProblem(error)
}
