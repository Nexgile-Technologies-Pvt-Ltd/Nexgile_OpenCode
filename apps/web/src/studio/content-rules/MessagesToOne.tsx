/**
 * How many messages of agents one person gets in a day, from all agents of an area together (docs/agents/messages-to-one.md): how many, what follows with the
 * next one, and whose messages are not counted.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { kindOfException, MESSAGES_LIMITS, MESSAGES_OVER, type MessagesOver, USUAL_MESSAGES } from '@nexgile/agent-spec/content-rules'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { useUnsentFields } from '../unsent'
import { Lines } from './Lists'
import { Card, type CardProps, ChangeDialog, Choice, Fact, placeOf, SMALL_BUTTON } from './parts'
import { differenceOf, linesOf, messagesOf, withMessages, withoutCounting } from './rules'
import { overWord } from './words'

/** Another number comes from a version that somebody has written elsewhere, and stays until it is changed. */
const NUMBERS = [1, 2, USUAL_MESSAGES, 4, 5, 10, 20, 50, 100]

export function MessagesToOne({ rules, edit }: CardProps) {
  const { t } = useTranslation()
  const asks = messagesOf(rules)
  const [isOpen, setOpen] = useState(false)
  const areas = t('studio.contentRules.areasDecide')
  const numbers = asks && !NUMBERS.includes(asks.most) ? [...NUMBERS, asks.most].toSorted((a, b) => a - b) : NUMBERS
  return (
    <Card title={t('studio.contentRules.messages.title')} name="messages">
      <p className="text-label-sm text-secondary">{t('studio.contentRules.messages.about')}</p>
      {edit ? (
        <Choice<MessagesOver | 'areas'>
          name="messages" label={t('studio.contentRules.messages.over')} value={asks?.over ?? 'areas'} isLong options={[['areas', areas] as const, ...MESSAGES_OVER.map((over) => [over, overWord(t, over)] as const)]}
          onChange={(over) => edit.choose(withMessages(over === 'areas' ? null : { over }))}
        />
      ) : <Fact name="messages" label={t('studio.contentRules.messages.over')}>{asks ? overWord(t, asks.over) : areas}</Fact>}
      {asks && (edit ? (
        <Choice name="messages-most" label={t('studio.contentRules.messages.most')} value={String(asks.most)} options={numbers.map((most) => [String(most), formatNumber(most)] as const)} onChange={(most) => edit.choose(withMessages({ most: Number(most) }))} />
      ) : <Fact name="messages-most" label={t('studio.contentRules.messages.most')}>{formatNumber(asks.most)}</Fact>)}
      {asks && (
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-2 text-label-sm" data-rules-except={asks.except.length}>
          <div className="min-w-0 flex-1">
            <p className="font-medium">{t('studio.contentRules.messages.except')}</p>
            {asks.except.length === 0 ? <p className="text-secondary">{t('studio.contentRules.messages.except.none')}</p> : (
              <ul role="list" className="mt-1 flex min-w-0 flex-wrap gap-1.5">
                {asks.except.map((one) => <li key={one} dir="auto" className="max-w-full rounded-full bg-fill-selected px-2.5 py-0.5 wrap-anywhere">{one}</li>)}
              </ul>
            )}
          </div>
          {edit && <SecondaryButton onClick={() => setOpen(true)} className={SMALL_BUTTON} aria-label={t('studio.contentRules.messages.except.change')} data-rules-change="messages-except">{t('studio.contentRules.change')}</SecondaryButton>}
        </div>
      )}
      {edit && asks && isOpen && <ExceptDialog all={asks.except} edit={edit} onClose={() => setOpen(false)} />}
    </Card>
  )
}

function ExceptDialog({ all, edit, onClose }: { all: readonly string[]; edit: NonNullable<CardProps['edit']>; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  /** The list as it was when the dialog opened. */
  const [was] = useState(all)
  const { fields: { text }, type, forget } = useUnsentFields(placeOf(edit, 'messages-except'), { text: was.join('\n') })
  const [isTouched, setTouched] = useState(false)
  const entries = [...new Set(linesOf(text).map((one) => one.toLowerCase()))]
  const wrong = entries.find((one) => kindOfException(one) === null)
  const most = formatNumber(MESSAGES_LIMITS.except)
  const problem = wrong !== undefined
    ? t('studio.contentRules.messages.except.wrong', { word: wrong.length > 40 ? `${wrong.slice(0, 40)}…` : wrong })
    : entries.length > MESSAGES_LIMITS.except ? t('studio.contentRules.words.tooMany', { most, number: formatNumber(entries.length) }) : null
  return (
    <ChangeDialog
      name="messages-except" title={t('studio.contentRules.messages.except.change')} about={<p>{t('studio.contentRules.messages.except.about')}</p>} save={edit.save} forget={forget} onClose={onClose}
      change={() => {
        setTouched(true)
        return problem === null ? withoutCounting(differenceOf(was, entries)) : null
      }}
    >
      <Lines id={`${id}-except`} name="messages-except" label={t('studio.contentRules.messages.except')} hint={t('studio.contentRules.words.hint', { most })} value={text} rows={8} problem={isTouched ? problem : null} onChange={(value) => type('text', value)} />
    </ChangeDialog>
  )
}
