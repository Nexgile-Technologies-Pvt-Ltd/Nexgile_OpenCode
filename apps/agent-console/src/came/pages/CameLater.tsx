/** On the page of a run: what came for its case after it had begun, the newest first, who has read it, and the button for whoever looks after the runs. */
import { useEffect, useId, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { isBlocked, useSend } from '../../inbox/use-send.ts'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import type { Times } from '../../runs/times.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { isHeard } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Link } from '../../ui/Link.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Failed } from '../../ui/Page.tsx'
import { Said } from '../../ui/Voice.tsx'
import { type CameLater, whence } from '../words.ts'
import { Different } from './Different.tsx'

export interface CameLaterProps {
  area: AreaOfMe
  run: string
  /** As the page of the run knows it: with another one, this asks again. */
  stand: { came: number; read: number; toRead: number }
  times: Times
  isPrint: boolean
  /** The run may go on now. */
  refresh?(): void
  /** It stands there, or it is known that nothing can be said. */
  onKnown?(): void
}

const SAID = { read: 'came.look.said', known: 'came.look.known', more: 'came.look.more' } as const

export function CameLaterOf({ area, run, stand, times, isPrint, refresh, onKnown }: CameLaterProps) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const id = useId()
  const params = { area: area.id, run }
  const known = useAnswer('runs.came_again', { params })
  const me = useAnswer('me.get').data
  const { state, send } = useSend(known.refresh)
  const [said, setSaid] = useState<keyof typeof SAID | null>(null)
  const { data, error } = known
  const later = data?.cameAgain
  useEffect(() => {
    if (later && (later.came !== stand.came || later.read !== stand.read)) void known.refresh()
  }, [stand.came, stand.read])
  const isThere = data !== undefined || error !== null
  useEffect(() => {
    if (isThere) onKnown?.()
  }, [isThere])
  // the answer got lost, and the page has heard since that somebody has read it: whoever stands in the record now
  const isLost = state.kind === 'unsure' && isHeard(known.at, state.since) && !!later && later.read >= later.toRead
  useEffect(() => {
    if (isLost) refresh?.()
  }, [isLost])
  if (!later) return error ? <Failed error={error} refresh={known.refresh} /> : null
  const mayLook = maySee({ needs: 'runs.read_came_again' }, area.roles)
  const isUnread = later.read < later.toRead
  const says = said ?? (isLost ? (later.looked?.person.id === me?.id ? 'read' : 'known') : null)
  const look = (): void => {
    setSaid(null)
    void send(
      () => client('runs.read_came_again', { params, body: { upTo: later.came } }),
      async ({ outcome }: Answer<'runs.read_came_again'>) => {
        setSaid(outcome)
        await known.refresh()
        refresh?.()
      },
    )
  }
  return (
    <section aria-labelledby={id} data-came-later={later.came} className="my-4 max-w-3xl space-y-3 rounded-lg border bg-paper p-4 text-label print:border-0 print:p-0">
      <h2 id={id} tabIndex={-1} className="text-lg font-semibold">
        {t('came.later')}
      </h2>
      <p>{t('came.goesOn')}</p>
      {later.run !== run && (
        <p>
          {t('came.otherRun')}{' '}
          <Link to={areaPath(area.id, 'runs', later.run)} className="font-medium underline underline-offset-2">
            {t('came.otherRun.go')}
          </Link>
        </p>
      )}
      <ol className="divide-y divide-subtle border-y">
        {later.things.map((one) => (
          <li key={`${one.number} ${one.at}`} className="space-y-2 py-3">
            <p className="break-words">
              {whence(texts, one, times)}
              {!one.onlyThanks && one.number > later.read && <strong className="font-semibold"> · {t('came.unread')}</strong>}
            </p>
            {one.onlyThanks && <p data-only-thanks>{t('came.onlyThanks')}</p>}
            <Different came={one.onlyThanks ? saidIn(one) : one} fields={later.fields} times={times} />
          </li>
        ))}
      </ol>
      {later.things.length < later.came && <p className="text-secondary">{t('came.older', { count: later.came - later.things.length })}</p>}
      <Looked later={later} times={times} />
      {isUnread && later.things.some(({ number, waits }) => waits && number > later.read) && <p className="font-medium">{t('came.waits')}</p>}
      {isUnread && mayLook && !isPrint && (
        <Button look="main" disabled={isBlocked(state, known.at)} onClick={look}>
          {t('came.read')}
        </Button>
      )}
      <Said className="empty:hidden">{says && <Notice kind={says === 'more' ? 'info' : 'good'}>{t(SAID[says])}</Notice>}</Said>
      <div role="alert" className="empty:hidden">
        {state.kind === 'unsure' && isUnread && <NoAnswer text="came.look.unsure" at={known.at} lost={state} />}
      </div>
      {state.kind === 'error' && <ErrorNotice error={state.error} />}
    </section>
  )
}

/** Of a letter that says nothing but thanks, its words: that it names no amount any more says nothing. */
const saidIn = ({ differs, hasMore }: CameLater['things'][number]) => ({ differs: differs && differs.filter((one) => Object.hasOwn(one, 'now')), hasMore })

function Looked({ later: { looked, toRead }, times }: { later: CameLater; times: Times }) {
  const { t } = useTexts()
  if (looked === null) return null
  const said = { who: looked.person.name === null ? t('shell.somebody') : visible(looked.person.name), at: times.moment(looked.at) }
  return <p data-looked={looked.upTo}>{t(looked.upTo < toRead ? 'came.looked.before' : 'came.looked', said)}</p>
}
