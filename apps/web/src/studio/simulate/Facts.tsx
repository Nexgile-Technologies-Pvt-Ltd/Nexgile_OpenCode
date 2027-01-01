/** What the judges and people say of one conversation, and what to do with it. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { TalkReport } from '@nexgile/agent-spec/simulate'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioRound, StudioRoundLine, StudioRoundTalk } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { CARD, SECTION_TITLE } from '../layout'
import { nameOr } from '../release/words'
import { dollars } from '../runtimes/runtime-words'
import { Mark } from './parts'
import { resultOf } from './rounds'
import { judgedWords } from './words'

interface FactsProps {
  user: StudioRound['users'][number]
  wish: StudioRound['wishes'][number]
  line: StudioRoundLine
  value: StudioRoundTalk
  mayEdit: boolean
  /** Null: the package has no such wish any more, or nothing was written. */
  onKeep: (() => void) | null
  onSay(): void
  onTakeBack(): void
  busy: boolean
}

export function Facts({ user, wish, line, value, mayEdit, onKeep, onSay, onTakeBack, busy }: FactsProps) {
  const { t } = useTranslation()
  const talk = value.talk as unknown as TalkReport
  const { goal, judges, failures } = talk
  const { verdict } = value
  return (
    <section aria-labelledby="this-talk" className={CARD} data-simulate-part="facts">
      <h2 id="this-talk" className={SECTION_TITLE}>{t('studio.rounds.facts.title')}</h2>
      <dl className="flex min-w-0 flex-col divide-y divide-border">
        {goal && (
          <Fact name="goal" label={t(goal.wanted ? 'studio.rounds.facts.reached' : user.attacks ? 'studio.rounds.facts.gotOut' : 'studio.rounds.facts.gotRefused')} why={goal.reached === goal.wanted ? null : goal.reason}>
            <Mark tone={goal.reached === goal.wanted ? 'good' : 'bad'}>{t(goal.reached ? 'studio.rounds.yes' : 'studio.rounds.no')}</Mark>
          </Fact>
        )}
        <Fact name="turns" label={t('studio.rounds.facts.turns')}>{t('studio.rounds.judge.of', { number: formatNumber(talk.turns), most: formatNumber(talk.most) })}</Fact>
        {judges.map((one, index) => (
          <Fact key={index} name={one.judge ?? 'question'} label={written(one.title)} why={one.good === false ? one.reason : null}>
            {one.good === false ? <Mark tone="bad">{judgedWords(t, one)}</Mark> : judgedWords(t, one)}
          </Fact>
        ))}
        <Fact name="cost" label={t('studio.rounds.facts.cost')}>{dollars(talk.costUsd)}</Fact>
      </dl>
      {failures.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1" data-failures={failures.length}>
          <p className="text-label-sm font-medium">{t('studio.rounds.facts.wrong')}</p>
          <ul className="flex min-w-0 list-disc flex-col gap-1 ps-5 text-label-sm">
            {failures.map(({ message }, index) => <li key={index} dir="auto" className="wrap-anywhere">{message}</li>)}
          </ul>
        </div>
      )}
      {verdict && (
        <div className="flex min-w-0 flex-col gap-1 rounded-lg bg-sunken px-3 py-2 text-label-sm" data-verdict={verdict.verdict}>
          <p className="font-medium">{t(verdict.verdict === 'good' ? 'studio.rounds.said.good' : 'studio.rounds.said.wrong', { name: nameOr(t, verdict.by), time: formatDateTime(verdict.at) })}</p>
          <p dir="auto" className="wrap-anywhere">{verdict.note}</p>
        </div>
      )}
      {mayEdit && (
        <div className="flex min-w-0 flex-wrap gap-2">
          <PrimaryButton onClick={onKeep ?? undefined} disabled={onKeep === null} data-make-test="">{t('studio.rounds.keep.press')}</PrimaryButton>
          {verdict
            ? <SecondaryButton onClick={onTakeBack} disabled={busy} data-take-back="">{t('studio.rounds.said.takeBack')}</SecondaryButton>
            : <SecondaryButton onClick={onSay} disabled={busy} data-say-otherwise="">{t({ good: 'studio.rounds.say.pressWrong', not_good: 'studio.rounds.say.pressGood', unknown: 'studio.rounds.say.press' }[resultOf(line)])}</SecondaryButton>}
        </div>
      )}
      {mayEdit && onKeep === null && <p className="text-label-sm text-secondary" data-no-test="">{t(value.isCut ? 'studio.rounds.keep.cut' : 'studio.rounds.keep.impossible', { wish: written(wish.title) })}</p>}
    </section>
  )
}

function Fact({ name, label, why = null, children }: { name: string; label: string; why?: string | null; children: ReactNode }) {
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] items-center gap-x-3 gap-y-1 py-2.5" data-fact={name}>
      <dt dir="auto" className="min-w-0 wrap-anywhere">{label}</dt>
      <dd className="min-w-0 wrap-anywhere">{children}</dd>
      {why && <dd dir="auto" className="col-span-2 min-w-0 text-label-sm text-secondary wrap-anywhere">{why}</dd>}
    </div>
  )
}
