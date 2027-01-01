/** The card "Try it" (GRD-4): a text goes to the model of an area for tests, with the rules that the page shows. Nobody keeps the text. */
import { useId, useRef, useState } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { STUDIO_RULE_TRY_LIMITS as L, type StudioTriedText, type StudioWhichRules } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { LINK } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { studioRulesTryPath } from '../paths'
import { useUnsentText } from '../unsent'
import { triedWords } from './judged-words'
import { JudgedFinds } from './JudgedFinds'
import { Card, Choice, Refused } from './parts'
import { endWords, foundLines, gapLines, TEXT_FIELD, tryProblem } from './try-words'
import type { AskedPlace } from './use-places'
import { type Asked, isSameQuestion, useTry } from './use-try'

export interface TryJudgedProps {
  client: StudioClient
  orgId: string
  slug: string
  rules: StudioWhichRules
  revision: string
  place: AskedPlace | null
  projectId: string | null
  /** False: no rule in words is in this version yet. */
  asks: boolean
  isSaving: boolean
}

/** The rules in words do not hold in this area, or it is too old to know them: whoever tries a text has to hear it. Else none of them is about such a text. */
const whyNotAsked = (t: TFunction, { gaps }: Pick<StudioTriedText, 'gaps'>): string =>
  gapLines(t, { gaps: gaps.filter(({ gap, name }) => gap === 'judged' || (gap === 'rule' && name?.startsWith('content.judged'))) }).map(({ text }) => text).join(' ') || t('studio.contentRules.judged.tried.notAsked')

export function TryJudged({ client, orgId, slug, rules, revision, place, projectId, asks, isSaving }: TryJudgedProps) {
  const { t } = useTranslation()
  const id = useId()
  const [text, setText] = useUnsentText(`rules.judged.try.${orgId}`)
  const [way, setWay] = useState<'to_system' | 'input'>('to_system')
  const [isTouched, setTouched] = useState(false)
  const [said, setSaid] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  const { answered, busy, error, ask, stop } = useTry(client, orgId)
  const now: Asked = { rules, place: way, projectId, revision, text, read: '', before: [] }
  const problem = text.trim() === '' ? t('studio.contentRules.try.text.missing') : text.length > L.chars ? t('studio.contentRules.try.text.long', { max: formatNumber(L.chars) }) : null
  const mayAsk = place !== null && projectId !== null && asks
  const check = async () => {
    if (busy !== null || !mayAsk || isSaving) return
    setTouched(true)
    if (problem !== null) return field.current?.focus()
    setSaid('')
    const next = await ask(now, { runtimeId: place.runtimeId, area: place.area, name: place.name })
    if (next) setSaid(next.answer.tried.judged ? triedWords(t, next.answer.tried.judged) : whyNotAsked(t, next.answer.tried))
  }
  const tried = answered?.answer.tried
  const isOld = answered !== null && !isSameQuestion(answered.asked, now)
  // what the other rules found is not the matter of this card, and must not be overlooked either
  const others = tried ? foundLines(t, tried, answered.asked.place).length + tried.more : 0
  return (
    <Card title={t('studio.contentRules.judged.try.title')} name="judged-try">
      <form noValidate className="flex min-w-0 flex-col items-start gap-3" onSubmit={(event) => { event.preventDefault(); void check() }}>
        <div className="flex w-full min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-text`} className="sr-only">{t('studio.contentRules.try.text.title')}</label>
          <textarea
            id={`${id}-text`} ref={field} rows={4} dir="auto" value={text} placeholder={t('studio.contentRules.judged.try.placeholder')} aria-invalid={isTouched && problem ? true : undefined} aria-describedby={isTouched && problem ? `${id}-problem` : undefined}
            onChange={(event) => { setText(event.target.value); setTouched(false) }} className={`${TEXT_FIELD} min-h-24`} data-judged-text=""
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.nativeEvent.isComposing) return
              event.preventDefault()
              void check()
            }}
          />
          {isTouched && problem && <p id={`${id}-problem`} role="alert" className="text-label-sm text-destructive" data-rules-problem="">{problem}</p>}
        </div>
        <Choice<'to_system' | 'input'> name="judged-way" label={t('studio.contentRules.judged.try.as')} value={way} options={(['to_system', 'input'] as const).map((one) => [one, t(`studio.contentRules.judged.try.as.${one}`)] as const)} onChange={setWay} className="w-full" />
        <div className="flex flex-wrap items-center gap-2">
          <PrimaryButton type="submit" disabled={!mayAsk || busy !== null || isSaving} data-judged-check="">{t(busy !== null ? 'studio.contentRules.judged.try.asking' : 'studio.contentRules.judged.try.title')}</PrimaryButton>
          {busy !== null && <SecondaryButton onClick={stop} data-judged-stop-try="">{t('studio.contentRules.try.runtime.stop')}</SecondaryButton>}
        </div>
      </form>
      {!asks && <p className="text-label-sm text-secondary" data-judged-cannot="rules">{t('studio.contentRules.judged.try.noRules')}</p>}
      <p role="status" className="sr-only" data-judged-said="">{said}</p>
      <Refused error={error} problemOf={tryProblem} stays />
      {answered && tried && (
        <div data-press-result="" className="flex min-w-0 flex-col gap-3">
          {isOld && <p className="text-label-sm text-secondary" data-rules-is-old="">{t('studio.contentRules.try.old')}</p>}
          {endWords(t, tried, answered.asked.place).map(({ key, text: words, tone }) => <p key={key} className={`text-label-sm font-medium ${tone === 'stop' ? 'text-destructive' : ''}`} data-rules-end={key}>{words}</p>)}
          {tried.judged ? <JudgedFinds judged={tried.judged} /> : <p className="text-label-sm" data-judged-found="none">{whyNotAsked(t, tried)}</p>}
        </div>
      )}
      <p className="text-label-sm text-secondary">
        {others > 0 ? t('studio.contentRules.judged.tried.others', { count: others, number: formatNumber(others) }) : t('studio.contentRules.judged.tried.allRules')}{' '}
        <ShellLink href={studioRulesTryPath(slug, { place: way, rules: String(rules) })} className={LINK}>{t('studio.contentRules.try.pageTitle')}</ShellLink>
      </p>
    </Card>
  )
}
