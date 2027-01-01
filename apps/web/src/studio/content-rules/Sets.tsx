/**
 * The ready sets of rules for laws (SAF-8, docs/agents/rules-for-laws.md) beside the other rules: a switch for each. What a set changes is shown before
 * it goes into the draft.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { changesOfRules, findLawSet, isLawSetId, LAW_SET_IDS, type LawSetId, setsInUse, withSets, type WrittenRules } from '@nexgile/agent-spec/content-rules'
import type { StudioContentRulesPage } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { ShellLink } from '../../shell/ShellLink'
import { LINK } from '../changes/parts'
import { Switch } from '../judges/parts'
import { studioContentRulesPath } from '../paths'
import { useStep } from '../release/parts'
import { DifferenceTable } from './Draft'
import { Card, type CardProps, Refused } from './parts'
import { type Rules, withSet } from './rules'
import { openQuestions, type SetsSeen } from './use-sets'
import { rulesProblem, setTitle } from './words'

/** The set that `?set=` names. */
export const setIn = (query: URLSearchParams): LawSetId | null => {
  const id = query.get('set')
  return id !== null && isLawSetId(id) ? id : null
}

export const numberOfDraft = ({ draft, newest }: StudioContentRulesPage): number => draft?.version.number ?? (newest?.version.number ?? 0) + 1

export interface SetsProps extends CardProps {
  page: StudioContentRulesPage
  slug: string
  sets: SetsSeen
}

export function Sets({ rules, edit, page, slug, sets }: SetsProps) {
  const { t } = useTranslation()
  const [turned, setTurned] = useState<LawSetId | null>(null)
  return (
    <Card title={t('studio.contentRules.sets.title')} name="sets" aside={<ShellLink href={studioContentRulesPath(slug, { view: 'sets' })} className={`${LINK} inline-flex min-h-6 items-center text-label-sm`} {...{ 'data-rules-to-laws': '' }}>{t('studio.contentRules.sets.laws.open')}</ShellLink>}>
      <ul role="list" className="flex min-w-0 flex-col gap-1">
        {LAW_SET_IDS.map((id) => <SetRow key={id} id={id} rules={rules} mayTurn={edit !== null} slug={slug} open={openQuestions(id, rules, sets.outside)} onTurn={() => setTurned(id)} />)}
      </ul>
      <p className="text-label-sm text-secondary" data-rules-no-advice="">{t('studio.contentRules.sets.noAdvice')}</p>
      {edit && turned && <TurnDialog id={turned} rules={rules} edit={edit} number={numberOfDraft(page)} onClose={() => setTurned(null)} />}
    </Card>
  )
}

function SetRow({ id, rules, mayTurn, slug, open, onTurn }: { id: LawSetId; rules: Rules; mayTurn: boolean; slug: string; open: number; onTurn(): void }) {
  const { t } = useTranslation()
  const about = useId()
  const isOn = rules.sets?.[id] !== undefined
  const name = setTitle(t, id)
  const count = t('studio.contentRules.sets.rules', { count: findLawSet(id).rules.length, number: formatNumber(findLawSet(id).rules.length) })
  const rest = open > 0 ? t('studio.contentRules.sets.open', { count: open, number: formatNumber(open) }) : isOn ? t('studio.contentRules.sets.nowInUse') : ''
  return (
    <li className="flex min-w-0 flex-col py-1" data-rules-set={id} data-on={isOn} data-open={open}>
      <div className="flex min-w-0 items-center gap-3">
        <Switch name={id} isOn={isOn} label={name} isLocked={!mayTurn} describedBy={about} onChange={onTurn} />
        <ShellLink href={studioContentRulesPath(slug, { set: id })} className={`${LINK} inline-flex min-w-6 items-center text-label-sm font-semibold max-md:min-h-11 max-md:min-w-11`} {...{ 'data-rules-set-open': id }}>{name}</ShellLink>
      </div>
      <p id={about} className="ps-12 text-label-sm text-secondary wrap-anywhere">{id === 'fair' && !isOn ? t('studio.contentRules.sets.of.fair.row') : [count, rest].filter(Boolean).join(', ')}</p>
    </li>
  )
}

/** What is different with the set, or without it, before it goes into the draft. `isNewer`: it is on, and takes in what a newer edition adds. */
export function TurnDialog({ id, rules, edit, number, isNewer = false, onClose }: { id: LawSetId; rules: Rules; edit: NonNullable<CardProps['edit']>; number: number; isNewer?: boolean; onClose(): void }) {
  const { t } = useTranslation()
  const { busy, error, run } = useStep(undefined, rulesProblem)
  const isOn = rules.sets?.[id] !== undefined
  const next = isNewer || !isOn
  const change = withSet(id, next)
  const changes = changesOfRules(withSets(rules as WrittenRules), withSets(change(rules) as WrittenRules))
  const answers = Object.keys(rules.sets?.[id]?.answers ?? {}).length
  const name = setTitle(t, id)
  const mode = isNewer ? 'newer' : isOn ? 'off' : 'on'
  const about = changes.length > 0 ? `studio.contentRules.sets.turn.${mode}.about` : next ? 'studio.contentRules.sets.turn.allThere' : 'studio.contentRules.sets.turn.othersHold'
  return (
    <SettingsDialog
      name="rules-set" title={t(`studio.contentRules.sets.turn.${mode}.title`, { name })} wide="xl" busy={busy !== null} onClose={onClose}
      description={<p>{t(about, { number, name })}</p>}
      actions={(
        <>
          <SecondaryButton onClick={onClose} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton>
          <PrimaryButton onClick={() => void run('turn', async () => { await edit.save(change); onClose() })} disabled={busy !== null} data-rules-set-turn={mode}>
            {t(busy ? 'studio.contentRules.saving' : `studio.contentRules.sets.turn.${mode}.press`, { number })}
          </PrimaryButton>
        </>
      )}
    >
      {changes.length > 0 && <DifferenceTable changes={changes} />}
      {!next && answers > 0 && <p className="text-label-sm" data-rules-set-answers-go={answers}>{t('studio.contentRules.sets.turn.answersGo', { count: answers, number: formatNumber(answers) })}</p>}
      <p className="text-label-sm text-secondary">{t('studio.contentRules.sets.noAdvice')}</p>
      <Refused error={error} />
    </SettingsDialog>
  )
}

/** Above the own rules: what the sets add stands in none of the cards below. */
export function SetsAdd({ rules }: { rules: Rules }) {
  const { t } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  const on = setsInUse(rules as WrittenRules)
  if (!on.some((id) => changesOfRules({}, rules.sets![id]!.adds ?? {}).length > 0)) return null
  const names = formatList(on.map((id) => setTitle(t, id)))
  return (
    <p className="rounded-xl border border-border bg-raised px-4 py-3 text-label-sm shadow-lift-1 sm:px-5" data-rules-sets-add={on.join(' ')}>
      {t('studio.contentRules.sets.add', { count: on.length, names })}{' '}
      <button type="button" className={`${LINK} inline-flex min-h-6 items-center`} onClick={() => setOpen(true)} data-rules-all-that-holds="">{t('studio.contentRules.sets.all')}</button>
      {isOpen && (
        <SettingsDialog
          name="rules-all" title={t('studio.contentRules.sets.allTitle')} wide="xl" description={<p>{t('studio.contentRules.sets.allAbout', { names })}</p>} onClose={() => setOpen(false)}
          actions={<SecondaryButton onClick={() => setOpen(false)}>{t('common.close')}</SecondaryButton>}
        >
          <DifferenceTable isAll changes={changesOfRules({}, withSets(rules as WrittenRules))} />
        </SettingsDialog>
      )}
    </p>
  )
}
