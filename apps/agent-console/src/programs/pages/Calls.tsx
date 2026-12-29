/** What was sent in the last 30 days and what waits: how each call went, and for those who look after it a way to send it once more. */
import { useState } from 'react'
import { ApiError } from '../../api/client.ts'
import { isBlocked, useSend } from '../../inbox/use-send.ts'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { Dot } from '../../runs/pages/StateMark.tsx'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useNow, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { ListField, ListForm } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { aheadIn, momentIn } from '../../ui/time.ts'
import { Said } from '../../ui/Voice.tsx'
import { type AskedCalls, type Call, CALL_STATES, callsOf, callsQuery, eventWords, outcomeWords, searchFor, shortOf, stateKey } from '../hooks.ts'

export function Calls({ area: { id: area, roles } }: { area: AreaOfMe }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const asked = callsOf(address.query())
  const known = useAnswer('webhook_calls.list', { params: { area }, query: callsQuery(asked) })
  const { data: hooks } = useAnswer('webhooks.list', { params: { area } })
  const { data } = known
  const isAsked = asked.webhook + asked.state + asked.run + asked.before !== ''
  const go = (to: Partial<AskedCalls>): void => address.go(areaPath(area, 'programs', 'calls') + searchFor(to))
  const mayAgain = maySee({ needs: 'webhook_calls.send_again' }, roles)
  const nothing = nothingOn(t, asked.before, t(isAsked ? 'programs.calls.nothing' : 'programs.calls.none'))
  return (
    <Page title={t('programs.calls')} known={known}>
      <p className="mb-4">
        <Link to={areaPath(area, 'programs')} className="text-label text-link underline underline-offset-2 hover:no-underline">
          {t('programs.back')}
        </Link>
      </p>
      <section aria-labelledby="calls" className="max-w-5xl">
        <h2 id="calls" className="sr-only">
          {t('programs.calls')}
        </h2>
        <p className="mb-4 max-w-3xl text-label text-secondary">{t('programs.calls.more')}</p>
        <ListForm
          values={{ webhook: asked.webhook, state: asked.state, run: asked.run }}
          from={asked.before}
          found={data ? { count: data.calls.length, hasMore: data.next !== null, nothing } : null}
          send={t('runs.list.find')}
          onSend={(to) => go(to)}
        >
          <ListField label={t('programs.address')} className="min-w-0 basis-64">
            <select name="webhook" className={FIELD}>
              <option value="">{t('programs.calls.every')}</option>
              {/* one that was removed can still be asked for by the address of this page */}
              {asked.webhook && !hooks?.webhooks.some(({ id }) => id === asked.webhook) && <option value={asked.webhook}>{t('programs.calls.other')}</option>}
              {hooks?.webhooks.map((one) => (
                <option key={one.id} value={one.id}>
                  {shortOf(one.address)}
                </option>
              ))}
            </select>
          </ListField>
          <ListField label={t('programs.calls.state')} className="basis-48">
            <select name="state" className={FIELD}>
              <option value="">{t('programs.calls.all')}</option>
              {CALL_STATES.map((one) => (
                <option key={one} value={one}>
                  {t(stateKey(one))}
                </option>
              ))}
            </select>
          </ListField>
          <ListField label={t('programs.calls.run')} className="min-w-0 flex-1 basis-48">
            <input name="run" type="search" maxLength={200} autoComplete="off" className={FIELD} />
          </ListField>
        </ListForm>
        {data &&
          (data.calls.length === 0 ? (
            <Notice>{nothing}</Notice>
          ) : (
            <ul className="divide-y divide-subtle rounded-lg border bg-paper">
              {data.calls.map((one) => (
                <OneCall key={one.id} area={area} call={one} mayAgain={mayAgain} at={known.at} refresh={known.refresh} />
              ))}
            </ul>
          ))}
        <ListPages
          label={t('programs.calls.pages')}
          back={asked.before ? { text: t('agents.releases.newest'), go: () => go({ ...asked, before: '' }) } : null}
          on={data?.next ? { text: t('agents.releases.older'), go: () => go({ ...asked, before: data.next! }) } : null}
        />
      </section>
    </Page>
  )
}

const TONES = { waits: 'waiting', sent: 'good', given_up: 'bad', not_needed: 'plain' } as const

function OneCall({ area, call, mayAgain, at, refresh }: { area: string; call: Call; mayAgain: boolean; at: number | null; refresh(): Promise<void> }) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  const now = useNow()
  const { state, send } = useSend(refresh)
  /** When it was tried last before somebody pressed. Another time, or that it waits, says that the press has arrived, also when its answer got lost. */
  const [pressed, setPressed] = useState<{ triedAt: string | null } | null>(null)
  const hasArrived = pressed !== null && (call.state === 'waits' || call.triedAt !== pressed.triedAt)
  const failed = call.code !== null && call.state !== 'sent'
  const ahead = call.again ? aheadIn(language, Math.max(0, Date.parse(call.again) - now)) : null
  const name = call.number === null ? eventWords(texts, call.event) : t('programs.call.of', { event: call.event, number: String(call.number) })
  const sendAgain = (): void => {
    setPressed({ triedAt: call.triedAt })
    void send(
      () =>
        client('webhook_calls.send_again', { params: { area, call: call.id }, body: {} }).catch((error: unknown) => {
          // it is on its way already, by another window or by a press whose answer got lost
          if (!(error instanceof ApiError && error.reason === 'not_again' && call.state !== 'not_needed')) throw error
          return null
        }),
      refresh,
    )
  }
  return (
    <li className="gap-4 px-4 py-3 text-label sm:grid sm:grid-cols-[minmax(0,5fr)_minmax(0,4fr)_9rem]">
      <div className="min-w-0">
        <h3 className="font-semibold break-words">{name}</h3>
        <p className="wrap-anywhere text-secondary">{visible(shortOf(call.address))}</p>
        <p className="text-secondary">
          {momentIn(language, Date.parse(call.at))}
          {call.run !== null && (
            <>
              {' · '}
              <Link to={areaPath(area, 'runs', call.run)} className="text-link underline underline-offset-2 hover:no-underline" aria-label={t('programs.call.run.label', { event: name })}>
                {t('programs.call.run')}
              </Link>
            </>
          )}
        </p>
      </div>
      <div className="mt-2 min-w-0 sm:mt-0">
        <p className="inline-flex items-baseline gap-2 font-medium">
          <Dot tone={call.state === 'waits' && failed ? 'bad' : TONES[call.state]} />
          {t(stateKey(call.state))}
        </p>
        {call.tries > 0 && (call.status !== null || call.code !== null) && <p className={failed ? 'text-destructive' : 'text-secondary'}>{failed && ahead ? t('programs.last.again', { last: outcomeWords(texts, call), ahead }) : outcomeWords(texts, call)}</p>}
        {call.tries > 1 && <p className="text-secondary">{t('programs.call.tries', { count: call.tries })}</p>}
      </div>
      {mayAgain && (
        <div className="mt-2 sm:mt-0 sm:justify-self-end">
          {/* it stays while the call is on its way, because the keyboard is there. Another press does no harm */}
          {(call.canSendAgain || pressed !== null) && (
            <Button disabled={isBlocked(state, at)} onClick={sendAgain} aria-label={t('programs.again.label', { event: name })}>
              {t('programs.again')}
            </Button>
          )}
          <Said className="text-secondary empty:hidden">{hasArrived && t('programs.again.done')}</Said>
          <div role="alert" className="empty:hidden">
            {state.kind === 'unsure' && !hasArrived && <NoAnswer text="box.unsure" at={at} lost={state} />}
          </div>
          {state.kind === 'error' && <ErrorNotice error={state.error} />}
        </div>
      )}
    </li>
  )
}
