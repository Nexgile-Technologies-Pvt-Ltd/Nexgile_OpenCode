/** The summary that the agent hears in the place of the older messages: what it says, what a program has copied out of them, and the way to correct it. */
import { useEffect, useId, useRef, useState } from 'react'
import { ApiError } from '../../api/client.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, isHeard, Lost } from '../../state/lost.ts'
import type { Times } from '../../runs/times.ts'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { Lingers } from '../../ui/Lingers.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { openDialog } from '../../ui/open-dialog.ts'
import { visible } from '../../ui/outside.ts'
import { Waiting } from '../../ui/Page.tsx'
import { NotTaken } from './NotTaken.tsx'

export interface SummaryWindowProps {
  area: string
  conversation: string
  /** An ended conversation needs no other summary. */
  mayCorrect: boolean
  times: Times
  onClose(): void
  onChange(): void
}

export function SummaryWindow({ area, conversation, mayCorrect, times, onClose, onChange }: SummaryWindowProps) {
  const { t } = useTexts()
  const { client, voice } = useConsole()
  const id = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const params = { area, conversation }
  const { data, at, error, refresh, isLost } = useAnswer('conversations.summary', { params })
  /** What the person writes, and the number of the summary in whose place it comes. */
  const [draft, setDraft] = useState<{ text: string; instead: number } | null>(null)
  const [state, setState] = useState<'idle' | 'sends' | ApiError | Lost>('idle')
  /** The person comes back from the field to the button. */
  const wasCorrecting = useRef(false)
  useEffect(() => openDialog(dialog.current, voice), [])
  const isOther = draft !== null && data !== undefined && data.number !== draft.instead
  const done = (): void => {
    dialog.current?.close()
    voice.say(t('chat.summary.corrected.said'))
    onChange()
  }
  /** What the last press has sent. Whoever writes on after a lost answer, or goes back to the words from before, has not corrected anything yet. */
  const sent = useRef('')
  // the answer got lost, and the summary says now what the person wrote
  const wasDone = state instanceof Lost && isHeard(at, state.since) && data?.by === 'person' && [data.text, draft?.text].every((text) => text?.trim() === sent.current)
  useEffect(() => {
    if (wasDone) done()
  }, [wasDone])
  const save = async (): Promise<void> => {
    if (!draft || state === 'sends') return
    sent.current = draft.text.trim()
    setState('sends')
    try {
      await client('conversations.correct_summary', { params, body: { text: draft.text, instead: draft.instead } })
      await refresh()
      done()
    } catch (why) {
      setState(failureOf(why))
      void refresh()
    }
  }
  return (
    <dialog ref={dialog} aria-labelledby={id} onClose={onClose} className="m-auto w-[calc(100%-1rem)] max-w-2xl overflow-hidden rounded-xl border border-subtle bg-floating p-0 text-foreground shadow-elev-3">
      <div className="flex max-h-[calc(var(--seen,100dvh)-2rem)] flex-col">
        <h2 id={id} className="shrink-0 border-b border-subtle px-4 py-4 text-title sm:px-6">
          {t('chat.summary')}
        </h2>
        <div tabIndex={0} role="group" aria-labelledby={id} className="min-h-0 space-y-4 overflow-y-auto overscroll-contain p-4 text-label sm:px-6">
          {error ? <ErrorNotice error={error} /> : !data ? <Waiting isLost={isLost} /> : (
            <>
              <p className="text-secondary">
                {t('chat.summary.more', { count: data.messages })} {t(data.by === 'person' ? 'chat.summary.byYou' : data.isCorrected ? 'chat.summary.goesOn' : 'chat.summary.byAgent', { at: times.moment(data.at) })}
              </p>
              {draft === null ? (
                data.isReadable ? <p dir="auto" className="break-words whitespace-pre-wrap">{visible(data.text)}</p> : <Notice>{t('chat.notReadable')}</Notice>
              ) : (
                <label className="block">
                  <span className="mb-1 block font-medium">{t('chat.summary.correct.field')}</span>
                  <textarea autoFocus rows={10} value={draft.text} readOnly={state === 'sends'} onChange={(event) => setDraft({ ...draft, text: event.target.value })} className={`${FIELD} py-2`} />
                  <span className="mt-1 block text-secondary">{t('chat.summary.correct.hint')}</span>
                </label>
              )}
              {isOther && (
                <Notice>
                  <p className="mb-2">{t('chat.summary.other')}</p>
                  <p dir="auto" className="mb-2 break-words whitespace-pre-wrap">{visible(data.text)}</p>
                  <Button onClick={() => setDraft({ ...draft, instead: data.number })}>{t('chat.summary.other.mine')}</Button>
                </Notice>
              )}
              <NotTaken error={typeof state === 'object' && !isOther ? state : null} at={at} />
              {data.values.length > 0 && (
                <section className="space-y-1">
                  <h3 className="font-medium">{t('chat.summary.values')}</h3>
                  <ul className="space-y-1">
                    {data.values.map(({ turn, by, values }, index) => (
                      <li key={index} className="break-words">
                        <span className="text-secondary">{t(by === 'person' ? 'chat.summary.message.you' : 'chat.summary.message.agent', { number: turn })}</span> <bdi>{values.map(visible).join(' · ')}</bdi>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {data.acts.length > 0 && (
                <section className="space-y-1">
                  <h3 className="font-medium">{t('chat.summary.acts')}</h3>
                  <ul className="space-y-1">
                    {data.acts.map(({ turn, title, input, state: became }, index) => (
                      <li key={index} className="break-words">
                        <span className="font-medium">{visible(title)}</span>: {t(`chat.summary.act.${became}`)} <span className="text-secondary">({t('chat.summary.message.agent', { number: turn })})</span>
                        {input !== null && <bdi className="block text-secondary">{visible(input)}</bdi>}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-subtle bg-paper px-4 py-3 sm:px-6">
          <Lingers isShown={draft !== null}>
            <Button look="main" disabled={state === 'sends' || draft?.text.trim() === '' || isOther} onClick={() => void save()}>
              {t('chat.summary.correct.save')}
            </Button>
            <Button
              disabled={state === 'sends'}
              onClick={() => {
                setDraft(null)
                setState('idle')
              }}
            >
              {t('reason.back')}
            </Button>
          </Lingers>
          <Lingers isShown={draft === null}>
            {mayCorrect && data?.isReadable && data.isNewest && (
              <Button autoFocus={wasCorrecting.current} onClick={() => {
                  wasCorrecting.current = true
                  setDraft({ text: data.text, instead: data.number })
                }}>
                {t('chat.summary.correct')}
              </Button>
            )}
            <Button onClick={() => dialog.current?.close()}>{t('chat.source.close')}</Button>
          </Lingers>
        </div>
      </div>
    </dialog>
  )
}
