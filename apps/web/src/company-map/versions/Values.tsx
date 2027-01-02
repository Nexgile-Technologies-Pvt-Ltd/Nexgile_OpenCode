/**
 * What a number is before a change and after it (CMP-7, docs/cloud/company-map-versions.md, "What does this change?"): asked of the source now, with the
 * rights of the person who looks, and kept nowhere.
 */
import { useEffect, useRef } from 'react'
import type { CompanyMapValue, CompanyMapValueOf, CompanyMapValues } from '@nexgile/platform-client'
import { noteInWords } from '@nexgile/shared/databases/answer-notes'
import { WholeAmounts } from '@nexgile/ui/whole-amounts'
import { useAnswer } from '../../cloud/use-answer'
import { activeLanguage } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { codeOf } from '../../shell/errors'
import { useMapText } from '../../studio/ontology/map-text'
import { Problem } from '../../studio/ontology/parts'
import { written } from '@nexgile/agent-spec/signs'
import { CHIP } from '../Chips'
import { changeOfValues, daysName, periodName, valueInWords } from './words'
import type { VersionsClient } from './use-versions'

/** What is known of both values, for whoever decides with them. `unknown`: the source did not say them. */
export type ValuesSeen = 'asking' | 'known' | 'unknown'

const NOT_SAID: ReadonlySet<CompanyMapValue['why']> = new Set(['away', 'too_long', 'limit', 'other'])
/** The source did not say what this changes. Something that is missing in a text is said where the text is, and a number without a row has no value. */
export const isUnknown = ({ periods }: Pick<CompanyMapValues, 'periods'>): boolean => periods.some(({ before, after }) => NOT_SAID.has(before.why) || NOT_SAID.has(after.why))

export interface ValuesProps {
  client: VersionsClient
  orgId: string
  /** The number. */
  id: string
  before: CompanyMapValueOf
  after: CompanyMapValueOf
  /** What the second one is called. `now`: it counts already. `change`: it waits for a yes. `after`: both are of the past. */
  second: 'now' | 'change' | 'after'
  /** False: the person has to want it, because each look asks their source. */
  isWanted: boolean
  /** It is asked in a moment, unless the person goes on before. */
  isSoon?: boolean
  /** Another word on the button that asks. */
  askWords?: string
  onWant(): void
  onSeen?(seen: ValuesSeen): void
}

export function Values({ client, orgId, id, before, after, second, isWanted, isSoon = false, askWords, onWant, onSeen }: ValuesProps) {
  const t = useMapText()
  const key = `${orgId} ${id} ${JSON.stringify(before)} ${JSON.stringify(after)}`
  const { value, isOther, error, reading, again } = useAnswer(isWanted ? key : null, (signal) => client.call('companyMapVersions.values', { params: { orgId }, body: { id, before, after } }, { signal }))
  const shown = isOther ? null : value
  const isAsking = isWanted ? reading : isSoon
  const seen: ValuesSeen | null = !isWanted ? null : isAsking ? 'asking' : shown && !isUnknown(shown) ? 'known' : 'unknown'
  const say = useRef(onSeen)
  useEffect(() => { say.current = onSeen })
  useEffect(() => { if (seen) say.current?.(seen) }, [seen])
  if (!isWanted && !isSoon) return <SecondaryButton onClick={onWant} className="self-start" data-values-ask="">{askWords ?? t('companyMap.values.ask')}</SecondaryButton>
  return (
    <div className="flex min-w-0 flex-col gap-2" data-values={isAsking ? 'asking' : error !== null ? 'failed' : 'said'} aria-busy={isAsking || undefined}>
      {shown?.periods.map((period) => <Period key={period.period} period={period} second={second} />)}
      {shown?.known && <Known known={shown.known} />}
      <div role="status" className="text-label-sm text-secondary empty:hidden" data-answer-waits={isAsking && !shown ? '' : undefined}>
        {isAsking && !shown ? t('companyMap.values.asking') : shown ? [shown.isOwnRows ? t('companyMap.values.ownRows') : null, t('companyMap.values.askedNow')].filter(Boolean).join(' ') : null}
      </div>
      {error !== null && codeOf(error) !== 'rate_limited' && <Problem error={error} onRetry={again} reading={reading} />}
      {error !== null && codeOf(error) === 'rate_limited' && <p className="text-label-sm">{t('companyMap.values.tooOften')}</p>}
      {shown && isUnknown(shown) && <SecondaryButton onClick={again} disabled={isAsking} className="self-start" data-values-again="">{t('common.retry')}</SecondaryButton>}
    </div>
  )
}

const CHANGE: Readonly<Record<string, string>> = { same: 'bg-sunken text-secondary', other: 'bg-sunken text-secondary' }

export function Period({ period, second }: { period: CompanyMapValues['periods'][number]; second: ValuesProps['second'] }) {
  const t = useMapText()
  const { before, after } = period
  const name = periodName(t, period)
  const change = changeOfValues(t, before, after)
  // the same reason on both sides is said once
  const isSame = before.why !== null && before.why === after.why && before.message === after.message
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-6 gap-y-1 text-label" data-values-of={period.period}>
      {isSame ? <p className="min-w-0 wrap-anywhere">{t('companyMap.values.both', { period: name })} <Why of={before} /></p> : (
        <>
          <p className="min-w-0 wrap-anywhere" data-value="before">{t('companyMap.values.before', { period: name })} <Said of={before} /></p>
          <p className="min-w-0 wrap-anywhere" data-value="after">{t(`companyMap.values.${second}`, { period: name })} <Said of={after} /></p>
        </>
      )}
      {change && <span className={`${CHIP} ${CHANGE[change.kind] ?? 'bg-info-tint text-info'}`} data-value-change={change.kind}>{change.words}</span>}
    </div>
  )
}

/** Somebody knows what comes out for some days. A change that makes it wrong can be right all the same, and whoever approves has to know of it. */
export function Known({ known: { is, comesTo, isRight, ...days } }: { known: NonNullable<CompanyMapValues['known']> }) {
  const t = useMapText()
  const words = { period: daysName(t, days), answer: valueInWords(is, comesTo.unit) }
  if (isRight !== false) return (
    <p className="min-w-0 text-label text-secondary wrap-anywhere" data-known-answer={isRight ? 'right' : 'unknown'}><WholeAmounts>{t(isRight ? 'companyMap.values.known.right' : 'companyMap.values.known.unknown', words)}</WholeAmounts>{!isRight && <> <Why of={comesTo} /></>}</p>
  )
  return (
    <div className="rule-point text-label" data-risk="high" data-known-answer="wrong">
      <p className="min-w-0 wrap-anywhere"><WholeAmounts>{t('companyMap.values.known.wrong', words)}</WholeAmounts> <Said of={comesTo} /></p>
      <p className="min-w-0 text-label-sm wrap-anywhere">{t('companyMap.values.known.which')}</p>
    </div>
  )
}

function Said({ of }: { of: CompanyMapValue }) {
  const t = useMapText()
  if (of.value !== null) return <strong className="font-semibold tabular-nums"><WholeAmounts>{valueInWords(of.value, of.unit)}</WholeAmounts></strong>
  return of.why === null ? <span className="text-secondary" data-no-value="none">{t('companyMap.values.why.none')}</span> : <Why of={of} />
}

/** Here the platform knows more than the reason: what is missing, what the source said, and which one of several it was. Every other reason has words of its own. */
const SAYS_MORE: ReadonlySet<CompanyMapValue['why']> = new Set(['not_complete', 'closed', 'away', 'limit', 'no_day', 'other'])
function Why({ of: { why, message } }: { of: CompanyMapValue }) {
  const t = useMapText()
  return (
    <span className="text-secondary" data-no-value={why ?? 'none'}>
      {t(`companyMap.values.why.${why ?? 'none'}`)}{message !== null && SAYS_MORE.has(why) && <>. <span dir="auto">{noteInWords(written(message), activeLanguage(), (key, values) => t(key, values))}</span></>}
    </span>
  )
}
