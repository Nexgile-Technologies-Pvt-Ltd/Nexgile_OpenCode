/** Call now: what the form says goes out once, before anybody keeps it. The dialog shows what the other system gets, with the values of the time filled in. */
import { useRef, useState } from 'react'
import { namesOfRequests } from '../../api/names-of-requests.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { visible } from '../../ui/outside.ts'
import { Asking } from '../../ui/ReasonDialog.tsx'
import { changes, wholeAddress } from '../call.ts'
import type { ScheduleValue } from '../form.ts'
import type { Look } from './NextFive.tsx'
import { NotDone } from './Refused.tsx'

/** What goes out, as `schedules.look` says it. */
interface Sent {
  method: string
  path: string
  headers: Array<{ name: string; value: string }>
  body?: string
}

/** `POST https://shop.example.com/v2/reports/day`, its headers and what is sent. */
export function SentCall({ sent, address }: { /** Of `schedules.look`: `first.input` or `now`. */ sent: Record<string, unknown> | null | undefined; address: string }) {
  if (!sent) return null
  const { method, path, headers = [], body } = sent as unknown as Sent
  return (
    <pre dir="ltr" className="max-h-60 overflow-auto rounded-lg border border-subtle bg-fill-selected p-3 font-mono text-mono-ui wrap-anywhere whitespace-pre-wrap" tabIndex={0}>
      {`${method} ${visible(wholeAddress(address, path))}`}
      {headers.map(({ name, value }) => `\n${visible(name)}: ${visible(value)}`)}
      {body !== undefined && `\n\n${visible(body)}`}
    </pre>
  )
}

interface CallNowProps {
  area: string
  name: string
  value: ScheduleValue
  /** Null: what the Runtime says to it is not there yet. */
  look: Look | null
  address: string
  offBecause: string | null
  /** False: something is missing, and the form says what. */
  mayOpen(): boolean
  onDone(): void
}

export function CallNow({ area, name, value, look, address, offBecause, mayOpen, onDone }: CallNowProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [isAsked, setAsked] = useState(false)
  const names = useRef(namesOfRequests())
  const press = useRef(0)
  return (
    <>
      <Button
        aria-haspopup="dialog"
        aria-disabled={offBecause !== null || undefined}
        aria-describedby={offBecause ?? undefined}
        onClick={() => {
          if (offBecause === null && mayOpen()) setAsked(true)
        }}
      >
        {t('schedules.call.now')}
      </Button>
      {isAsked && (
        <Asking
          look="main"
          reasonLabel={null}
          title={t('schedules.call.now.title')}
          confirm={t('schedules.call.now')}
          at={null}
          refresh={() => {}}
          close={() => setAsked(false)}
          said={() => t('schedules.call.now.said')}
          send={async () => {
            // the same press sent again after an answer that got lost calls nothing twice, and the next press is another call
            await client('schedules.try_call', { params: { area, name }, body: { value: value as Record<string, unknown> } }, { idempotencyKey: names.current([press.current, value]) })
            press.current++
          }}
          failed={(failure) => <NotDone failure={{ ...failure, isHeard: false }} unsure="schedules.call.now.unsure" />}
          onDone={onDone}
        >
          <div className="space-y-3 text-label">
            {look === null ? <p className="text-secondary">{t('shell.loading')}</p> : <SentCall sent={look.now} address={address} />}
            <ul className="list-disc space-y-1 ps-5">
              <li>{t('schedules.call.now.once')}</li>
              {value.call && changes(value.call.method) && <li className="font-medium">{t('schedules.call.now.changes')}</li>}
              <li>{t('schedules.call.now.kept')}</li>
            </ul>
          </div>
        </Asking>
      )}
    </>
  )
}
