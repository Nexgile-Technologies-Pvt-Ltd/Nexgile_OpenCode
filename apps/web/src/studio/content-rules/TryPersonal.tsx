/** A text to try the kinds of personal data on (GRD-7): what a model reads of it, with a sign in the place of what is hidden. Studio looks itself and keeps nothing of it. */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_RULE_TRY_LIMITS as L, type StudioContentRulesPage } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton } from '../../pages/page-parts'
import type { StudioClient } from '../home-store'
import { Card, Refused } from './parts'
import { Reads } from './TriedText'
import { endWords, gapLines, revisionOf, TEXT_FIELD, tryProblem, whichOf } from './try-words'
import { type Asked, isSameQuestion, useTry } from './use-try'

export function TryPersonal({ client, orgId, page, isSaving }: { client: StudioClient; orgId: string; page: StudioContentRulesPage; isSaving: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const [text, setText] = useState(() => t('studio.contentRules.personal.try.example'))
  const [isTouched, setTouched] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const { answered, busy, error, ask } = useTry(client, orgId)
  const rules = whichOf(null, page)
  const now: Asked = { rules, place: 'to_model', projectId: null, revision: revisionOf(page, rules), text, read: '', before: [] }
  const problem = text.trim() === '' ? t('studio.contentRules.try.text.missing') : text.length > L.chars ? t('studio.contentRules.try.text.long', { max: formatNumber(L.chars) }) : null
  const check = () => {
    if (busy !== null || isSaving) return
    setTouched(true)
    if (problem !== null) return field.current?.focus()
    void ask(now)
  }
  // after a switch the same text is looked at once more, so that somebody sees what the switch does
  const { revision } = now
  const isBehind = answered !== null && answered.asked.revision !== revision && answered.asked.text === text && busy === null && !isSaving && error === null
  const latest = useRef(now)
  latest.current = now
  useEffect(() => {
    if (isBehind) void ask(latest.current)
  }, [isBehind, revision, ask])

  const tried = answered?.answer.tried
  const signs = (tried?.reads ?? []).filter((part) => typeof part !== 'string')
  const isMoved = signs.some(({ kind, shown }) => kind === 'date' && shown !== undefined && /\D/.test(shown))
  const title = t('studio.contentRules.personal.try.title')
  return (
    <Card title={title} name="try-personal">
      <form noValidate className="flex min-w-0 flex-col items-start gap-3" onSubmit={(event) => { event.preventDefault(); check() }}>
        <textarea
          ref={field} rows={3} dir="auto" value={text} aria-label={t('studio.contentRules.try.text.title')} aria-invalid={isTouched && problem ? true : undefined} aria-describedby={isTouched && problem ? `${id}-problem` : undefined}
          onChange={(event) => { setText(event.target.value); setTouched(false) }} className={`${TEXT_FIELD} min-h-20`} data-personal-text=""
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.nativeEvent.isComposing) return
            event.preventDefault()
            check()
          }}
        />
        {isTouched && problem && <p id={`${id}-problem`} role="alert" className="text-label-sm text-destructive" data-rules-problem="">{problem}</p>}
        <PrimaryButton type="submit" disabled={busy !== null || isSaving} data-personal-check="">{t(busy !== null ? 'studio.contentRules.try.checking' : 'studio.contentRules.personal.try.title')}</PrimaryButton>
      </form>
      <Refused error={error} problemOf={tryProblem} stays />
      <p role="status" className="sr-only">{tried && t('studio.contentRules.personal.try.done', { count: signs.length, number: formatNumber(signs.length) })}</p>
      {tried && (
        <div data-press-result="" className="flex min-w-0 flex-col gap-2" data-personal-tried={signs.length}>
          <p className="text-label-sm font-medium">{t('studio.contentRules.try.reads.model')}</p>
          {!isSameQuestion(answered!.asked, now) && <p className="text-label-sm text-secondary" data-rules-is-old="">{t('studio.contentRules.try.old')}</p>}
          {endWords(t, tried, 'to_model').map(({ key, text: words, tone }) => <p key={key} className={`text-label-sm font-medium ${tone === 'stop' ? 'text-destructive' : ''}`} data-rules-end={key}>{words}</p>)}
          {tried.verdict !== 'refuse' && <Reads key={answered!.asked.text} reads={tried.reads} title={t('studio.contentRules.try.reads.model')} />}
          {signs.length === 0 && tried.verdict !== 'refuse' && <p className="text-label-sm text-secondary" data-personal-nothing="">{t('studio.contentRules.personal.try.nothing')}</p>}
          {gapLines(t, tried).map(({ key, text: words }) => <p key={key} className="text-label-sm text-secondary" data-personal-gap={key}>{words}</p>)}
        </div>
      )}
      <p className="text-label-sm text-secondary">{t(isMoved ? 'studio.contentRules.personal.try.moved' : 'studio.contentRules.personal.try.kept')}</p>
    </Card>
  )
}
