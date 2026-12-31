/** One set of rules (CTL-6): its name, who has it, and for each rule of it what the organisation says beside it. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Trash2 } from 'lucide-react'
import { RULE_PLACES, type OrganizationRules, type RuleKind, type RuleSet } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../format'
import { DangerButton, SecondaryButton } from '../pages/page-parts'
import { apart, nameProps } from '../shell/display'
import { kindsOf, looserThan } from './model'
import { KIND_WORDS, namesInWords, organizationWords, placeName, PLACE_WORDS, setWords, type Words } from './words'

export const CARD = '@container flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-raised p-4 shadow-lift-1 sm:p-5'
export const CHIP = 'inline-flex min-h-6 max-w-full items-center rounded-full bg-fill-selected px-2.5 py-0.5 text-label-sm wrap-anywhere'

/** "4 repositories", "Group “Outside help”": a single one by its name, more of a kind by their number. */
export function placeChips(set: Pick<RuleSet, 'places'>, words: Words): Array<{ kind: string; text: string }> {
  const { t, locale } = words
  return RULE_PLACES.flatMap((kind) => {
    const count = set.places.counts[kind] ?? 0
    const first = set.places.first.find((place) => place.kind === kind)
    if (count === 0) return []
    return [{ kind, text: count === 1 && first ? t(PLACE_WORDS[kind].named, { name: apart(placeName(first, words)) }) : t(PLACE_WORDS[kind].count, { count, number: formatNumber(count, { locale }) }) }]
  })
}

export function useWords(org: string): Words {
  const { t, i18n } = useTranslation()
  return { t: (key, values) => t(key, values ?? {}), locale: i18n.language || 'en', org }
}

export interface SetCardProps {
  set: RuleSet
  says: OrganizationRules
  words: Words
  onEdit(): void
  onPlaces(): void
  onCompare(): void
  onDelete(): void
}

export function SetCard({ set, says, words, onEdit, onPlaces, onCompare, onDelete }: SetCardProps) {
  const { t, locale } = words
  const id = useId()
  const chips = placeChips(set, words)
  const kinds = kindsOf(set.rules)
  const name = apart(set.name)
  return (
    <section aria-labelledby={id} className={CARD} data-rule-set={set.id} data-rule-set-version={set.version}>
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <h2 id={id} tabIndex={-1} className="min-w-0 flex-1 basis-40 text-label-lg font-semibold outline-none wrap-anywhere" {...nameProps(set.name, 200)} />
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {chips.length > 0 && (
            <ul className="flex min-w-0 flex-wrap items-center gap-2" aria-label={t('web.settings.ruleSets.holdsFor')}>
              {chips.map(({ kind, text }) => <li key={kind} className={CHIP} data-rule-set-has={kind}>{text}</li>)}
            </ul>
          )}
          <SecondaryButton onClick={onPlaces} aria-label={t(chips.length > 0 ? 'web.settings.ruleSets.placesOf' : 'web.settings.ruleSets.give.openOf', { name })} data-rule-set-places="">{t(chips.length > 0 ? 'web.settings.ruleSets.placesOpen' : 'web.settings.ruleSets.give.open')}</SecondaryButton>
          <SecondaryButton onClick={onCompare} aria-label={t('web.settings.ruleSets.compare.of', { name })} data-rule-set-compare="">{t('web.settings.ruleSets.compare.open')}</SecondaryButton>
        </div>
      </div>
      {set.description && <p className="whitespace-pre-line text-label-sm text-secondary wrap-anywhere" dir="auto">{set.description}</p>}
      {chips.length === 0 && <p className="text-label-sm text-secondary" data-rule-set-nowhere="">{t('web.settings.ruleSets.nowhere')}</p>}
      {kinds.length === 0 ? <p className="text-label-sm text-secondary" data-rule-set-empty="">{t('web.settings.ruleSets.saysNothing')}</p> : <RulesTable set={set} kinds={kinds} says={says} words={words} />}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
        <p className="min-w-0 text-caption text-secondary wrap-anywhere">
          {set.updatedBy ? t('web.settings.ruleSets.lastBy', { name: apart(set.updatedBy.name), date: formatDate(set.updatedAt, { locale }) }) : t('web.settings.ruleSets.last', { date: formatDate(set.updatedAt, { locale }) })}
        </p>
        <div className="flex flex-wrap gap-2">
          <SecondaryButton onClick={onEdit} aria-label={t('web.settings.ruleSets.edit.of', { name })} data-rule-set-edit="">{t('web.settings.ruleSets.edit.open')}</SecondaryButton>
          <DangerButton className="gap-1.5" onClick={onDelete} aria-label={t('web.settings.ruleSets.delete.of', { name })} data-rule-set-delete=""><Trash2 aria-hidden="true" className="size-3.5" />{t('web.settings.ruleSets.delete.open')}</DangerButton>
        </div>
      </div>
    </section>
  )
}

const HEAD = 'px-2.5 pb-1.5 text-start text-caption font-medium text-secondary'
/** On a narrow card each rule stands above its two values, which then say whose they are. */
const ROW = 'border-t border-border align-top text-label-sm max-@lg:flex max-@lg:flex-col max-@lg:gap-0.5 max-@lg:py-2'
const CELL = 'px-2.5 py-2 text-start wrap-anywhere max-@lg:p-0'

function RulesTable({ set, kinds, says, words }: { set: RuleSet; kinds: readonly RuleKind[]; says: OrganizationRules; words: Words }) {
  const { t } = words
  return (
    // The roles are said again, because a table that is laid out in another way loses them in some browsers
    <table role="table" className="w-full table-fixed border-collapse max-@lg:block">
      <caption className="sr-only">{t('web.settings.ruleSets.table.caption', { name: apart(set.name) })}</caption>
      <thead role="rowgroup" className="max-@lg:sr-only">
        <tr role="row">
          <th role="columnheader" scope="col" className={`w-[30%] ${HEAD}`}>{t('web.settings.ruleSets.table.rule')}</th>
          <th role="columnheader" scope="col" className={`w-[30%] ${HEAD}`}>{t('web.settings.ruleSets.table.organisation')}</th>
          <th role="columnheader" scope="col" className={HEAD}>{t('web.settings.ruleSets.table.set')}</th>
        </tr>
      </thead>
      <tbody role="rowgroup" className="max-@lg:block">
        {kinds.map((kind) => {
          const lost = looserThan(says, kind, set.rules)
          return (
            <tr key={kind} role="row" className={ROW} data-rule={kind}>
              <th role="rowheader" scope="row" className={`${CELL} font-normal max-@lg:font-medium`}>{t(KIND_WORDS[kind].name)}</th>
              <td role="cell" className={`${CELL} max-@lg:text-secondary`}><Small>{t('web.settings.ruleSets.table.organisation')}</Small>{organizationWords(kind, says, words)}</td>
              <td role="cell" className={CELL}>
                <Small>{t('web.settings.ruleSets.table.set')}</Small>
                <span className="font-semibold">{setWords(kind, set.rules, words)}</span>
                {lost && (
                  <span className="block text-secondary" data-rule-looser="">
                    {lost.length === 0 ? t('web.settings.ruleSets.looser') : t('web.settings.ruleSets.looserNames', { count: lost.length, names: namesInWords(lost, words, 3) })}
                  </span>
                )}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

/** Whose value this is, where the head of the column is out of sight. */
const Small = ({ children }: { children: string }) => <span className="hidden font-normal text-secondary max-@lg:inline" aria-hidden="true">{children}: </span>
