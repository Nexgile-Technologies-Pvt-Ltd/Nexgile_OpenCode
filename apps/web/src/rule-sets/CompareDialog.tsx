/** Two sets of rules side by side (CTL-6), with what the organisation says, and which of the two is the stricter one in each rule. */
import { useId, useState } from 'react'
import { RULE_KINDS, type RuleSet, type RuleSetList } from '@nexgile/platform-client'
import { SecondaryButton } from '../pages/page-parts'
import { SettingsDialog } from '../settings/components/SettingsDialog'
import { apart } from '../shell/display'
import { useFlag } from '../shell/flags'
import { PLUGIN_RULES_FLAG, showsKind, stricterOf } from './model'
import { KIND_WORDS, organizationWords, setWords, type Words } from './words'

const NAMES = 100

export function CompareDialog({ orgId, list, set, words, onClose }: { orgId: string; list: RuleSetList; set: RuleSet; words: Words; onClose(): void }) {
  const { t } = words
  const id = useId()
  const hasPlugins = useFlag(PLUGIN_RULES_FLAG, orgId)
  const others = list.items.filter((one) => one.id !== set.id)
  const [chosen, setChosen] = useState(others[0]?.id ?? '')
  const [isAll, setAll] = useState(false)
  const other = others.find((one) => one.id === chosen)
  const kinds = RULE_KINDS.filter((kind) => (isAll && showsKind(kind, hasPlugins)) || set.rules[kind] !== undefined || other?.rules[kind] !== undefined)
  const cell = (one: RuleSet, kind: (typeof RULE_KINDS)[number], isStricter: boolean) => (
    <td className="px-2.5 py-2 text-start wrap-anywhere" data-stricter={isStricter || undefined}>
      {one.rules[kind] === undefined ? <span className="text-secondary">{t('web.settings.ruleSets.compare.asOrganisation')}</span> : <span className={isStricter ? 'font-semibold' : ''}>{setWords(kind, one.rules, words, NAMES)}</span>}
      {isStricter && <span className="mt-1 block text-caption font-medium text-accent">{t('web.settings.ruleSets.compare.counts')}</span>}
    </td>
  )
  return (
    <SettingsDialog
      name="rule-set-compare"
      wide="xl"
      scrollBody
      title={<span className="wrap-anywhere">{t('web.settings.ruleSets.compare.title', { name: apart(set.name) })}</span>}
      onClose={onClose}
      actions={<SecondaryButton onClick={onClose}>{t('common.close')}</SecondaryButton>}
    >
      {others.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-with`} className="text-label-sm font-medium">{t('web.settings.ruleSets.compare.with')}</label>
          <select id={`${id}-with`} value={chosen} onChange={(event) => setChosen(event.target.value)} className="h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm sm:max-w-80 max-sm:h-11" data-rule-compare-with="">
            {others.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
          </select>
        </div>
      )}
      <p className="text-label-sm text-secondary">{t(other ? 'web.settings.ruleSets.compare.help' : 'web.settings.ruleSets.compare.helpAlone')}</p>
      <div className="min-w-0 overflow-x-auto" tabIndex={0} role="region" aria-label={t('web.settings.ruleSets.compare.title', { name: apart(set.name) })}>
        <table className="w-full min-w-[34rem] table-fixed border-collapse text-label-sm" data-rule-compare={kinds.length}>
          <caption className="sr-only">{t('web.settings.ruleSets.compare.title', { name: apart(set.name) })}</caption>
          <thead>
            <tr>
              {[t('web.settings.ruleSets.table.rule'), t('web.settings.ruleSets.table.organisation'), set.name, ...(other ? [other.name] : [])].map((head, at) => (
                <th key={at} scope="col" className="px-2.5 pb-1.5 text-start align-bottom text-caption font-medium text-secondary wrap-anywhere" dir={at > 1 ? 'auto' : undefined}>{head}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {kinds.map((kind) => {
              const stricter = other ? stricterOf(kind, set.rules, other.rules) : 'same'
              return (
                <tr key={kind} className="border-t border-border align-top" data-rule={kind}>
                  <th scope="row" className="px-2.5 py-2 text-start font-normal">
                    {t(KIND_WORDS[kind].name)}
                    {stricter === 'each' && <span className="mt-1 block text-caption text-secondary" data-rule-both="">{t('web.settings.ruleSets.compare.each')}</span>}
                  </th>
                  <td className="px-2.5 py-2 text-start wrap-anywhere">{organizationWords(kind, list.organization, words, NAMES)}</td>
                  {cell(set, kind, stricter === 'first')}
                  {other && cell(other, kind, stricter === 'second')}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <label className="flex min-h-9 w-fit cursor-pointer items-center gap-2 text-label-sm max-sm:min-h-11">
        <input type="checkbox" checked={isAll} onChange={(event) => setAll(event.target.checked)} className="size-4 shrink-0 accent-[var(--accent-solid)]" data-rule-compare-all="" />
        {t('web.settings.ruleSets.compare.all')}
      </label>
    </SettingsDialog>
  )
}
