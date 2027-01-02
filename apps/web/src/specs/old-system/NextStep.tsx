/**
 * OLD-1: what is next for the old system: the one step to go on with, what it may cost and a button; or that something works, or waits for
 * a person. Nothing that costs money begins here without a person who says so, once for this step or for all with "go on by itself".
 */
import { useTranslation } from 'react-i18next'
import type { OldSystem, OldSystemNext, OldSystemStep, OldSystemStepName } from '@nexgile/platform-client'
import { AlertCard } from '../components/AlertCard'
import { useWhoCan } from '../components/only-read'
import { SENTENCE_LIMIT } from '../components/piece-text'
import { aboutCost, usd } from '../recovery/model'
import { AUTO_ERROR_KEYS, AUTO_KEYS, AUTO_WITHOUT_PRICE_KEYS, isToPublish, reasonWords, STEP_KEYS, stepOf, wholeWords, whoseTurn } from './model'

const NEXT_KEYS = {
  sort: {
    plan: { title: 'specs.oldSystem.next.read.title', text: 'specs.oldSystem.next.read.text', button: 'specs.oldSystem.next.read.button' },
    start: { title: 'specs.oldSystem.next.sort.title', text: 'specs.oldSystem.next.sort.text', button: 'specs.oldSystem.next.sort.button' },
  },
  write: {
    plan: { title: 'specs.oldSystem.next.plan.title', text: 'specs.oldSystem.next.plan.text', button: 'specs.oldSystem.next.plan.button' },
    start: { title: 'specs.oldSystem.next.write.title', text: 'specs.oldSystem.next.write.text', button: 'specs.oldSystem.next.write.button' },
  },
  check: {
    plan: { title: 'specs.oldSystem.next.check.title', text: 'specs.oldSystem.next.check.text', button: 'specs.oldSystem.next.check.plan' },
    start: { title: 'specs.oldSystem.next.check.title', text: 'specs.oldSystem.next.check.text', button: 'specs.oldSystem.next.check.button' },
  },
  compare: {
    plan: { title: 'specs.oldSystem.next.compare.title', text: 'specs.oldSystem.next.compare.text', button: 'specs.oldSystem.next.compare.button' },
    start: { title: 'specs.oldSystem.next.compare.title', text: 'specs.oldSystem.next.compare.text', button: 'specs.oldSystem.next.compare.button' },
  },
} as const
export const nextKeys = ({ step, action }: Pick<OldSystemNext, 'step' | 'action'>) => NEXT_KEYS[step][action === 'plan' ? 'plan' : 'start']

/** A card cuts a long text, so what does not fit in it whole stands under it: who has to say something first, or what is spent. */
export function inCard(sentences: readonly string[]): { text: string; below: string } {
  let fit = 1
  while (fit < sentences.length && Array.from(sentences.slice(0, fit + 1).join(' ')).length <= SENTENCE_LIMIT) fit++
  return { text: sentences.slice(0, fit).join(' '), below: sentences.slice(fit).join(' ') }
}

/** What people do with the documents of a run, before the steps after it can begin. */
const AWAITED: ReadonlyArray<OldSystemStep['reason']> = ['documents_to_review', 'texts_to_accept', 'words_to_accept']
/** Text that an agent wrote, and that somebody accepts where it stands. */
export const isToAccept = (reason: OldSystemStep['reason']): boolean => reason === 'texts_to_accept' || reason === 'words_to_accept'

export function NextStep({ system, isUnpriced = false, mayStart, mayBudget, userId, acceptHref, onAcceptAll, onGo, onShow, onAuto }: {
  system: Pick<OldSystem, 'steps' | 'next' | 'auto'>
  /** Nobody entered a price for the agent's model: no step has a cost that is known, and no amount stops one. */
  isUnpriced?: boolean
  mayStart: boolean
  /** Says what the steps may cost when they go on by themselves. */
  mayBudget: boolean
  /** Who looks: a step can wait for one person alone. */
  userId?: string
  /** Where the text of the first document that waits for that is read and accepted; the bar there goes on to the next one. */
  acceptHref: string | null
  /** Accepts the text of all of them, once the person has said yes to the numbers; undefined for who may not. */
  onAcceptAll?: (() => Promise<void>) | undefined
  /** Does what is next, or opens the question what it may cost. */
  onGo(next: OldSystemNext): Promise<void> | void
  onShow(step: OldSystemStepName): void
  onAuto(): void
}) {
  const { t, i18n } = useTranslation()
  const who = useWhoCan()
  const { next, auto, steps } = system
  const goesOn = auto !== null && auto.error === null
  // what the line under it promises: a step goes on without a press, or only once a person has done something, or none is left
  const isMoving = next?.startsItself || steps.some((s) => s.state === 'unavailable' || s.reason === 'planning' || (s.state === 'going' && s.step !== 'experts' && s.step !== 'publish'))
  const goesOnAs = isMoving ? 'on' : next || AWAITED.includes(stepOf(system, 'write').reason) || AWAITED.includes(stepOf(system, 'check').reason) ? 'after' : 'none'
  const autoLine = auto && (
    <p className="text-label-sm text-foreground/70 wrap-anywhere" data-old-auto={auto.error ?? 'on'}>
      {t(!goesOn ? AUTO_ERROR_KEYS[auto.error!] : (isUnpriced ? AUTO_WITHOUT_PRICE_KEYS : AUTO_KEYS)[goesOnAs], { spent: usd(auto.spentUsd), budget: usd(auto.budgetUsd) })}
      {goesOn && auto.by?.name && <> {t('specs.oldSystem.auto.by', { name: auto.by.name })}</>}
    </p>
  )
  if (next) {
    const keys = nextKeys(next)
    const { estimate = null, spentUsd = 0 } = next.money ?? {}
    // only who manages the project says what a recovery run may cost, and its own page asks for it
    const itself = next.startsItself
    const waitsForAmount = (next.step === 'write' || next.step === 'check') && next.action === 'start' && !mayBudget && next.money !== null && next.money.budgetUsd === null
    const again = next.action !== 'plan' ? reasonWords(stepOf(system, next.step)) : null
    const what = again && stepOf(system, next.step).state === 'needs_you' ? t(again.key, again.values) : t(keys.text)
    const cost = [
      ...(estimate ? [isUnpriced ? t('specs.agent.price.unknown') : t(...aboutCost(estimate))] : []),
      ...(spentUsd > 0 ? [t('specs.oldSystem.next.spent', { spent: usd(spentUsd) })] : []),
    ]
    const sentences = itself ? [t('specs.oldSystem.next.itself'), ...cost, what] : [what, ...cost, ...(waitsForAmount && mayStart ? [t('specs.oldSystem.next.amountFirst')] : [])]
    if (!mayStart) {
      return (
        <div className="flex min-w-0 flex-col gap-1" data-old-next={`${next.step} ${next.action}`}>
          <p className="text-label-sm wrap-anywhere"><span className="font-semibold">{t(keys.title)}</span> {[...sentences, ...(itself ? [] : [who('specs.oldSystem.next.reader')])].join(' ')}</p>
          {autoLine}
        </div>
      )
    }
    const { text, below } = inCard(sentences)
    const whole = isUnpriced ? '' : wholeWords(system, t, i18n.language || 'en')
    return (
      <div className="flex min-w-0 flex-col gap-1.5" data-old-next={`${next.step} ${next.action}`}>
        <AlertCard
          kind={itself ? 'info' : 'question'}
          title={t(keys.title)}
          text={text}
          main={waitsForAmount ? { label: t('specs.oldSystem.next.show'), onPress: () => onShow(next.step) } : { label: t(itself ? 'specs.oldSystem.next.now' : next.action === 'plan' || (next.action === 'start' && stepOf(system, next.step).state === 'not_begun') ? keys.button : 'specs.oldSystem.next.goOn'), onPress: () => onGo(next) }}
          {...(mayBudget && !goesOn ? { quiet: { label: t('specs.oldSystem.auto.button'), onPress: onAuto } } : {})}
        />
        {below !== '' && <p className="text-label-sm text-foreground/70 wrap-anywhere" data-old-next-more="">{below}</p>}
        {whole !== '' && <p className="text-label-sm text-foreground/70 wrap-anywhere" data-old-next-whole="">{whole}</p>}
        {autoLine}
      </div>
    )
  }
  const waits = steps.find((s) => s.state === 'needs_you')
  const other = waits ? whoseTurn(waits, userId) : null
  if (waits && mayStart && !other) {
    const why = reasonWords(waits, userId)
    return (
      <div className="flex min-w-0 flex-col gap-1.5" data-old-next={`${waits.step} waits`}>
        <AlertCard kind="question" title={t('specs.oldSystem.next.waits', { step: t(STEP_KEYS[waits.step]) })} text={why ? t(why.key, why.values) : t('specs.oldSystem.next.waitsText')} main={isToAccept(waits.reason) && acceptHref ? { label: t('specs.oldSystem.next.accept'), href: acceptHref } : { label: t('specs.oldSystem.next.show'), onPress: () => onShow(waits.step) }} {...(isToAccept(waits.reason) && acceptHref && onAcceptAll ? { quiet: { label: t('specs.suggestions.dock.acceptAll'), onPress: onAcceptAll } } : {})} />
        {autoLine}
      </div>
    )
  }
  const going = steps.find((s) => s.state === 'going')
  if (!waits && !going && steps.every((s) => s.state !== 'unavailable') && isToPublish(system)) {
    return (
      <div className="flex min-w-0 flex-col gap-1.5" data-old-next="publish">
        <AlertCard kind="question" title={t('specs.oldSystem.next.publish.title')} text={t('specs.oldSystem.next.publish.text')} main={{ label: t('specs.oldSystem.next.show'), onPress: () => onShow('publish') }} />
        {autoLine}
      </div>
    )
  }
  return (
    <div className="flex min-w-0 flex-col gap-1" data-old-next={waits ? `${waits.step} waits` : going ? `${going.step} going` : 'nothing'}>
      <p role="status" className="text-label-sm">{waits ? (other?.name ? t('specs.oldSystem.next.waitsFor', { step: t(STEP_KEYS[waits.step]), name: other.name }) : t('specs.oldSystem.next.waitsReader', { step: t(STEP_KEYS[waits.step]) })) : going ? t('specs.oldSystem.next.going', { step: t(STEP_KEYS[going.step]) }) : t(steps.some((s) => s.state === 'unavailable') ? 'specs.oldSystem.next.unknown' : 'specs.oldSystem.next.nothing')}</p>
      {autoLine}
    </div>
  )
}
