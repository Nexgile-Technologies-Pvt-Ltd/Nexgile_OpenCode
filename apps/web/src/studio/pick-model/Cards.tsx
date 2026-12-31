/** The proposal, a cheaper model and a stronger one beside each other: what the tests say, what 1,000 runs cost, and how soon the first word comes. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioModelChoice, StudioModelTry, StudioPickedModel } from '@nexgile/platform-client'
import { formatDay, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { CARD, SECTION_TITLE } from '../layout'
import { timeWords } from '../release/words'
import { amountWords } from '../words'
import type { Take } from './into'
import { Chip } from './parts'
import { AS, costWords, unsaidWords } from './words'

type TriedModel = StudioModelTry['models'][number]

function Row({ name, label, children }: { name: string; label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-b border-border py-2 last:border-0" data-row={name}>
      <dt className="min-w-0 text-secondary">{label}</dt>
      <dd className="min-w-0 text-end wrap-anywhere">{children}</dd>
    </div>
  )
}

const STATES: Readonly<Record<Exclude<TriedModel['state'], 'done'>, string>> = { waiting: 'studio.pick.tests.waiting', running: 'studio.pick.tests.running', failed: 'studio.pick.tests.failed', stopped: 'studio.pick.tests.notTried' }
/** What the tests say of a model, or how far they are. */
function Tests({ result, tried }: { result: StudioPickedModel['result']; tried: TriedModel | undefined }) {
  const { t } = useTranslation()
  if (tried && (tried.state === 'waiting' || tried.state === 'running')) return <span className="text-secondary" data-try-state={tried.state}>{t(STATES[tried.state])}</span>
  if (result) return <b className="font-semibold">{t('studio.pick.tests.of', { right: formatNumber(result.right), all: formatNumber(result.tests) })}</b>
  return <span className="text-secondary" data-try-state={tried?.state ?? 'none'}>{t(tried && tried.state !== 'done' ? STATES[tried.state] : 'studio.pick.tests.notTried')}</span>
}

function PickedCard({ choice, picked, mayEdit, busy, isNow, onTake }: { choice: StudioModelChoice; picked: StudioPickedModel; mayEdit: boolean; busy: string | null; isNow: boolean; onTake(): void }) {
  const { t } = useTranslation()
  const { as, role, model, labels, result, fewer, isSlow, isOver, ends, endsSoon, firstWordMs, unsaid } = picked
  const isFirst = as === 'proposal'
  const { cost, from } = costWords(t, picked)
  const tried = choice.lastTry && !choice.lastTry.isOld ? choice.lastTry.models.find((one) => one.role === role && one.model === model) : undefined
  const title = `pick-${as}-${role}`
  const Button = isFirst ? PrimaryButton : SecondaryButton
  return (
    <li aria-labelledby={title} className={`${CARD} ${isFirst ? 'border-accent ring-2 ring-accent/20' : ''}`} data-picked={as} data-role={role}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h3 id={title} className={SECTION_TITLE}>{t(AS[as])}</h3>
        <span className="flex min-w-0 flex-wrap gap-1.5">
          {isFirst && choice.by !== 'order' && <Chip look="good" name="best">{t('studio.pick.chip.best')}</Chip>}
          {fewer > 0 && <Chip look="bad" name="fewer">{t('studio.pick.chip.fewer', { count: fewer, number: formatNumber(fewer) })}</Chip>}
          {isSlow && <Chip look="bad" name="slow">{t('studio.pick.chip.slow')}</Chip>}
          {isOver && <Chip look="bad" name="over">{t('studio.pick.chip.over')}</Chip>}
          {endsSoon && ends && <Chip look="bad" name="ends">{t('studio.pick.chip.ends', { day: formatDay(ends) })}</Chip>}
        </span>
      </div>
      <p dir="auto" className="-mt-2 min-w-0 text-label-sm text-secondary wrap-anywhere" data-model={model}>{[role, model, ...(labels ?? [])].join(' · ')}</p>
      <dl className="flex min-w-0 flex-col tabular-nums">
        <Row name="tests" label={t('studio.pick.row.tests')}><Tests result={result} tried={tried} /></Row>
        <Row name="cost" label={t('studio.pick.row.cost')}>
          {from ? <><b className="font-semibold">{cost}</b> <span className="text-label-sm text-secondary">{from}</span></> : <span className="text-secondary">{cost}</span>}
        </Row>
        <Row name="first-word" label={t('studio.pick.row.firstWord')}>{firstWordMs === null ? <span className="text-secondary">{t('studio.pick.notKnown')}</span> : <b className="font-semibold">{timeWords(t, firstWordMs)}</b>}</Row>
        {result?.ms != null && <Row name="run" label={t('studio.pick.row.run')}><b className="font-semibold">{timeWords(t, result.ms)}</b></Row>}
      </dl>
      {isOver && <p className="text-label-sm text-secondary" data-over="">{t('studio.pick.over', { money: amountWords(choice.needs.budget.amount, choice.needs.budget.currency) })}</p>}
      {unsaid.length > 0 && <p className="text-label-sm text-secondary" data-unsaid={unsaid.join(' ')}>{t('studio.pick.unsaid', { what: unsaidWords(t, unsaid) })}</p>}
      {tried?.state === 'failed' && tried.message && <p dir="auto" className="text-label-sm text-destructive wrap-anywhere" data-try-message="">{tried.message}</p>}
      <div className="mt-auto flex min-w-0">
        {isNow ? <p className="py-1.5 text-label-sm font-medium" data-has-it="">{t('studio.pick.hasIt')}</p> : mayEdit && (
          <Button
            onClick={onTake} disabled={busy !== null} data-take={role} className="max-w-full wrap-anywhere whitespace-normal"
            aria-label={isFirst ? undefined : t('studio.pick.takeNamed', { role, model })}
          >
            {isFirst ? t('studio.pick.take', { role }) : t('studio.pick.takeOther')}
          </Button>
        )}
      </div>
    </li>
  )
}

interface CardsProps {
  choice: StudioModelChoice
  /** What a press on a model writes, and whether the draft says it already. */
  takeOf(picked: StudioPickedModel): Take & { isNow: boolean }
  mayEdit: boolean
  busy: string | null
  onTake(take: Take): void
}

export function Cards({ choice, takeOf, mayEdit, busy, onTake }: CardsProps) {
  const { t } = useTranslation()
  return (
    <ul role="list" aria-label={t('studio.pick.models')} className="grid min-w-0 items-stretch gap-4 md:grid-cols-2 xl:grid-cols-3" data-pick-cards={choice.picked.length}>
      {choice.picked.map((picked) => {
        const take = takeOf(picked)
        return <PickedCard key={`${picked.as}-${picked.role}`} choice={choice} picked={picked} mayEdit={mayEdit} busy={busy} isNow={take.isNow} onTake={() => onTake(take)} />
      })}
    </ul>
  )
}
