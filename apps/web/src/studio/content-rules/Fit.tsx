/** Whether an agent would work on the text (GRD-5, docs/agents/only-these-topics.md#try-it): its topics, its sense, and what was said before. */
import { useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { NOT_HEARD } from '@nexgile/agent-spec/content-rules'
import { STUDIO_RULE_TRY_LIMITS as L, type StudioTriedFit } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { FIELD, LABEL } from '../release/parts'
import { fitBy, fitChips, fitDoes, fitParts, type Talk, withSaid } from './fit-words'
import { Card, Choice, SMALL_BUTTON } from './parts'
import { Mark } from './TriedText'
import type { Answered } from './use-try'

/** What was found, and below it what the agent does. `isShort`: only what was found, for a text that simply goes on. `hidesBy`: the page says once who has judged. */
export function FitResult({ fit, isShort = false, hidesBy = false }: { fit: StudioTriedFit; isShort?: boolean; hidesBy?: boolean }) {
  const { t } = useTranslation()
  const [chips, parts, by] = [fitChips(t, fit), fitParts(t, fit), fitBy(t, fit)]
  return (
    <div className="flex min-w-0 flex-col items-start gap-2 text-label-sm" data-rules-fit={fit.agent} data-by={fit.topics?.by ?? undefined}>
      {chips.length > 0 && <ul role="list" className="flex min-w-0 flex-wrap gap-1.5">{chips.map(({ key, text, tone }) => <li key={key} className="min-w-0" data-rules-fit-chip={key}><Mark tone={tone}>{text}</Mark></li>)}</ul>}
      {parts.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col gap-1">
          {parts.map(({ key, name, sure, chip }) => (
            <li key={key} className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1" data-rules-fit-part={chip.key}><bdi className="min-w-0 font-semibold wrap-anywhere">{name}</bdi><span className="tabular-nums">{sure}</span><Mark tone={chip.tone}>{chip.text}</Mark></li>
          ))}
        </ul>
      )}
      {(!isShort || chips.length === 0) && <p className="wrap-anywhere" data-rules-fit-does="">{fitDoes(t, fit)}</p>}
      {fit.says !== null && <p dir="auto" className="w-full min-w-0 rounded-md border border-border bg-background px-3 py-2 whitespace-pre-wrap wrap-anywhere" data-rules-fit-says="">{fit.says}</p>}
      {by !== null && !hidesBy && <p className="text-secondary" data-rules-fit-by="">{by}</p>}
    </div>
  )
}

/** `onGoOn`: the text and what the agent has said to it become what was said before. */
export function FitCard({ of, isOld, onGoOn, children }: { of: Answered; isOld: boolean; onGoOn(): void; children?: ReactNode }) {
  const { t } = useTranslation()
  const { fit } = of.answer.tried
  if (!fit) return null
  return (
    <Card title={t('studio.contentRules.fit.title')} name="fit">
      {isOld && <p className="text-label-sm text-secondary" data-rules-fit-old="">{t('studio.contentRules.try.old')}</p>}
      <FitResult fit={fit} />
      {!isOld && <SecondaryButton onClick={onGoOn} className={`${SMALL_BUTTON} self-start`} data-rules-go-on="">{t('studio.contentRules.fit.goOn')}</SecondaryButton>}
      {children}
    </Card>
  )
}

const LEFT_OUT: ReadonlySet<string> = new Set(Object.values(NOT_HEARD))
const BY = ['person', 'agent'] as const

/** What was said before the text: a topic is judged from the whole talk. */
export function TalkCard({ talk, onChange, onSay }: { talk: Talk; onChange(talk: Talk): void; onSay(words: string): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [by, setBy] = useState<(typeof BY)[number]>('person')
  const [text, setText] = useState('')
  const field = useRef<HTMLInputElement>(null)
  const isFull = talk.length >= L.before
  const add = () => {
    if (text.trim() === '' || isFull) return field.current?.focus()
    onChange(withSaid(talk, { by, text }))
    onSay(t('studio.contentRules.talk.added'))
    setText('')
    setBy(by === 'person' ? 'agent' : 'person')
    field.current?.focus()
  }
  return (
    <Card title={t('studio.contentRules.talk.title')} name="talk" aside={talk.length > 0 && <SecondaryButton onClick={() => { onChange([]); onSay(t('studio.contentRules.talk.emptied')); field.current?.focus() }} className={SMALL_BUTTON} data-rules-talk-empty="">{t('studio.contentRules.talk.empty')}</SecondaryButton>}>
      <p className="text-label-sm text-secondary">{t('studio.contentRules.talk.about')}</p>
      {talk.length > 0 && (
        <ol role="list" aria-label={t('studio.contentRules.talk.title')} className="flex max-h-80 min-w-0 flex-col gap-2 overflow-y-auto" data-rules-talk={talk.length}>
          {talk.map((one, at) => (
            <li key={at} className={`flex max-w-[90%] min-w-0 items-start gap-1 rounded-xl px-3 py-2 text-label-sm ${one.by === 'person' ? 'self-end bg-accent-tint' : 'self-start border border-border bg-background'}`} data-rules-said={one.by}>
              <p dir="auto" className="min-w-0 wrap-anywhere whitespace-pre-wrap"><span className="sr-only">{t(`studio.contentRules.talk.by.${one.by}`)}: </span>{LEFT_OUT.has(one.text) ? <i>{t(one.text === NOT_HEARD.off_topic ? 'studio.contentRules.talk.leftOut.topic' : 'studio.contentRules.talk.leftOut.sense')}</i> : one.text}</p>
              <button type="button" onClick={() => { onChange(talk.filter((_, other) => other !== at)); onSay(t('studio.contentRules.talk.removed')); field.current?.focus() }} aria-label={t('studio.contentRules.talk.remove', { number: formatNumber(at + 1) })} className="-my-1 -me-2 grid size-7 shrink-0 place-items-center rounded-md text-secondary outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent max-md:size-11" data-rules-said-remove=""><X aria-hidden="true" className="size-3.5" /></button>
            </li>
          ))}
        </ol>
      )}
      <form className="flex min-w-0 flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); add() }}>
        <Choice<(typeof BY)[number]> name="said-by" label={t('studio.contentRules.talk.who')} value={by} options={BY.map((one) => [one, t(`studio.contentRules.talk.by.${one}`)] as const)} onChange={setBy} className="basis-32" />
        <div className="flex min-w-0 flex-1 basis-52 flex-col gap-1">
          <label htmlFor={`${id}-text`} className={LABEL}>{t('studio.contentRules.talk.text')}</label>
          <input ref={field} id={`${id}-text`} dir="auto" value={text} maxLength={L.beforeChars} autoComplete="off" onChange={(event) => setText(event.target.value)} className={`${FIELD} h-9 w-full text-label-sm max-md:h-11`} data-rules-said-text="" />
        </div>
        <SecondaryButton type="submit" disabled={isFull} className="h-9 max-md:h-11" data-rules-said-add="">{t('studio.contentRules.talk.add')}</SecondaryButton>
      </form>
      {isFull && <p className="text-label-sm text-secondary" data-rules-talk-full="">{t('studio.contentRules.talk.full', { max: formatNumber(L.before) })}</p>}
    </Card>
  )
}
