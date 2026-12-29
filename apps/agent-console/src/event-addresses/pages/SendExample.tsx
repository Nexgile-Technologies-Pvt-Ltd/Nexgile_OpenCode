/** Sends the address a message as the other system would, signed with the secret of now. It is a real event: a run begins when the address takes it. */
import { useId, useRef, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { namesOfRequests } from '../../starts/refusal.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Field } from '../../ui/PageField.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { type AddressValue, BY_HAND, type OneAddress } from '../form.ts'
import { messageIn } from '../places.ts'
import { nameOf } from '../words.ts'

export type Sent = Answer<'event_addresses.send_example'>

interface SendExampleProps {
  area: string
  one: OneAddress
  /** The changes in the form are not kept yet: it goes to what holds now. */
  isChanged: boolean
  refresh(): void
  onSent(sent: Sent): void
}

/** Where the name of the event stands in the body itself, nobody writes it a second time. */
const asksForEvent = ({ address: { form }, value }: OneAddress): boolean => {
  const event = (value as unknown as AddressValue | null)?.event
  return event === undefined ? !BY_HAND.includes(form) : event.startsWith('headers.')
}
/** `customer.*` takes every event that begins so. */
const firstEvent = ({ value }: OneAddress): string => (value as unknown as AddressValue | null)?.take?.[0]?.replace(/\*$/, 'example') ?? 'example'

export function SendExample({ area, one, isChanged, refresh, onSent }: SendExampleProps) {
  const { address } = one
  const { t } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const [event, setEvent] = useState('')
  const [body, setBody] = useState('')
  const [wrong, setWrong] = useState<'event' | 'body' | null>(null)
  const box = useRef<HTMLDivElement>(null)
  /** The same values sent again after an answer that got lost are the same event. */
  const names = useRef(namesOfRequests())
  const sent = useRef<Sent | null>(null)
  const why = address.state === 'no_secret' ? 'addresses.example.noSecret' : address.state === 'gone' ? 'addresses.example.gone' : null
  const isReady = (): boolean => {
    const place = asksForEvent(one) && event.trim() === '' ? 'event' : messageIn(body) === null ? 'body' : null
    setWrong(place)
    if (place) box.current?.querySelector<HTMLElement>(`[data-field="${place}"] :is(input, textarea)`)?.focus()
    return place === null
  }
  return (
    <>
      <ReasonDialog
        label={t('addresses.example')}
        offBecause={why === null ? null : `${id}-why`}
        title={t('addresses.example.title', { title: nameOf(address) })}
        confirm={t('addresses.example.send')}
        confirmLook="main"
        reasonLabel={null}
        isForm
        isReady={isReady}
        onOpen={() => {
          names.current = namesOfRequests()
          setEvent(firstEvent(one))
          setBody(JSON.stringify(one.example, null, 2))
          setWrong(null)
        }}
        send={async () => {
          const message = { event: event.trim() || 'example', body }
          sent.current = await client('event_addresses.send_example', { params: { area, address: address.id }, body: message }, { idempotencyKey: names.current(message) })
        }}
        failed={({ error }) =>
          error === null ? <Notice kind="bad">{t('addresses.example.unsure')}</Notice> : error.reason === 'no_secret' ? <Notice kind="bad">{t('addresses.example.noSecret')}</Notice> : error.code === 'too_many' ? <Notice kind="bad">{t('addresses.why.too_many')}</Notice> : <ErrorWords error={error} />
        }
        refresh={refresh}
        at={null}
        said={() => ''}
        onDone={() => {
          if (sent.current) onSent(sent.current)
          refresh()
        }}
      >
        <div ref={box} className="space-y-4">
          <p className="text-label font-medium">{t('addresses.example.more')}</p>
          {isChanged && <Notice>{t('addresses.example.changed')}</Notice>}
          {asksForEvent(one) && (
            <Field field="event" label={t('addresses.example.event')} hint={t('addresses.example.event.hint')} error={wrong === 'event' ? t('starts.field.missing') : null}>
              {(shared) => <input {...shared} type="text" maxLength={200} autoComplete="off" spellCheck={false} value={event} onChange={({ target }) => setEvent(target.value)} />}
            </Field>
          )}
          <Field field="body" label={t('addresses.example.body')} error={wrong === 'body' ? t('addresses.example.notJson') : null}>
            {(shared) => <textarea {...shared} rows={10} spellCheck={false} value={body} onChange={({ target }) => setBody(target.value)} className={`${shared.className} py-1 font-mono text-mono-ui`} />}
          </Field>
        </div>
      </ReasonDialog>
      {why && (
        <span id={`${id}-why`} className="text-label text-secondary">
          {t(why)}
        </span>
      )}
    </>
  )
}
