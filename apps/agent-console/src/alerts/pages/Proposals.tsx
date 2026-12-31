/** The alerts that the Runtime proposes for an area: one press turns all of them on. Without a mail server, the person says where they go. */
import { useRef, useState } from 'react'
import { type Answer, ApiError } from '../../api/client.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { type DraftWay, newWay, wayValue } from '../form.ts'
import { newSecret } from '../shared.ts'
import { type AlertsOfArea, ruleOf, tellWords, whenMore, whenTitle } from '../words.ts'
import { type Changing, isThere } from './AlertList.tsx'
import { ChatFields, WebhookFields, type Wrong } from './Ways.tsx'
import { WhyNot } from './WhyNot.tsx'

interface ProposalsProps {
  area: string
  all: AlertsOfArea
  changing: Changing
  /** Before the answer: it can get lost, and this box is gone when they are on. */
  onSending(alerts: string[]): void
  onDone(answer: Answer<'alerts.turn_on'>): void
}

const NONE: Wrong = new Map()

export function Proposals({ area, all: { proposals, alerts, sendsMail, twoPeople }, changing, onSending, onDone }: ProposalsProps) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const [way, setWay] = useState<DraftWay>(() => newWay('chat', { isOn: true }))
  const [wrong, setWrong] = useState<Wrong>(NONE)
  const box = useRef<HTMLDivElement>(null)
  const sent = useRef<string[]>([])
  const done = useRef<Answer<'alerts.turn_on'>>({ made: [], waits: [] })
  const change = (next: Partial<DraftWay>): void => {
    setWrong(NONE)
    setWay({ ...way, ...next })
  }
  const isReady = (): boolean => {
    if (sendsMail) return true
    const { problems } = wayValue(way)
    setWrong(new Map([...problems].map(([at, text]) => [at, t(text)])))
    if (problems.size > 0) box.current?.querySelector<HTMLElement>('input')?.focus()
    return problems.size === 0
  }
  return (
    <section aria-labelledby="proposals" className="rounded-lg border bg-paper p-4">
      <h2 id="proposals" className="text-label-lg font-semibold">
        {t(alerts.length === 0 ? 'alerts.proposals.first' : 'alerts.proposals', { count: proposals.length })}
      </h2>
      <p className="mt-1 text-label text-secondary">{t(alerts.length === 0 ? 'alerts.proposals.first.more' : 'alerts.proposals.more')}</p>
      <ul className="mt-3 divide-y divide-subtle border-y border-subtle text-label">
        {proposals.map(({ alert, rule }) => {
          const read = ruleOf({ rule })
          const more = [whenMore(texts, read), ...(sendsMail ? tellWords(texts, read.tell) : [])].filter((one) => one !== '')
          return (
            <li key={alert} className="gap-4 py-2 sm:grid sm:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
              <span className="block font-medium">{whenTitle(texts, read.when)}</span>
              <span className="block text-secondary">{more.join(' · ')}</span>
            </li>
          )
        })}
      </ul>
      <div className="mt-4">
        <ReasonDialog
          label={t('alerts.proposals.on', { count: proposals.length })}
          look="main"
          title={t('alerts.proposals.on.title', { count: proposals.length })}
          confirm={t('alerts.proposals.on.now')}
          reasonLabel={t('changes.reason')}
          isForm={!sendsMail}
          isReady={isReady}
          send={async (reason) => {
            sent.current = proposals.map(({ alert }) => alert)
            onSending(sent.current)
            const { way: value, secret } = wayValue(way)
            try {
              done.current = await client('alerts.turn_on', { params: { area }, body: { ...(!sendsMail && { instead: { way: value, secret: secret ?? '' } }), reason } })
            } catch (error) {
              if (error instanceof ApiError && error.reason === 'wrong_secret') setWrong(new Map([[`way.${way.key}.secret`, t('alerts.refused.secret')]]))
              throw error
            }
          }}
          failed={(failure) => <WhyNot failure={failure} />}
          refresh={changing.refresh}
          at={changing.at}
          hasArrived={({ reason }: Failure) => {
            const states = sent.current.map((alert) => isThere(changing, alert, reason, null))
            if (states.some((state) => state === null)) return false
            done.current = { made: sent.current.filter((_, at) => states[at] === 'changed'), waits: sent.current.filter((_, at) => states[at] === 'waits') }
            return true
          }}
          said={() => ''}
          onDone={() => {
            changing.refresh()
            onDone(done.current)
          }}
          goesAway
        >
          {sendsMail ? (
            <p className="text-label">{t('alerts.proposals.mail')}</p>
          ) : (
            <div ref={box} className="space-y-3">
              <p className="text-label">{t('alerts.proposals.noMail')}</p>
              <fieldset>
                <legend className="mb-1 text-label font-medium">{t('alerts.form.tell')}</legend>
                {(['chat', 'webhook'] as const).map((kind) => (
                  <label key={kind} className="flex min-h-8 items-center gap-2 text-label pointer-coarse:min-h-11">
                    <input type="radio" name="instead" className="size-4 shrink-0" checked={way.kind === kind} onChange={() => change({ kind, secret: kind === 'webhook' ? newSecret() : '' })} />
                    {t(`alerts.way.${kind}`)}
                  </label>
                ))}
              </fieldset>
              {way.kind === 'chat' ? <ChatFields way={way} given={null} wrong={wrong} change={change} /> : <WebhookFields way={way} given={null} wrong={wrong} change={change} />}
            </div>
          )}
          <ul className="list-disc space-y-1 ps-5 text-label">
            <li>{t('alerts.keep.more')}</li>
            {twoPeople && <li>{t('changes.rule.second')}</li>}
          </ul>
        </ReasonDialog>
      </div>
    </section>
  )
}
