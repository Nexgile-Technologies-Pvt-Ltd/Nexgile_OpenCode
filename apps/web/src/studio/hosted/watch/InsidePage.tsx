/**
 * What somebody of our support reads with the key of a customer (RDY-8, docs/agents/hosted-runtime.md#support). Each press asks the Runtime once, and stands in the record of the customer before its answer is here.
 * So nothing is read by itself: not when the page opens, and not again after a while. Nothing of it is kept in the browser.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { afterMs } from '@nexgile/ui/steady-clock'
import type { HostedLookInside, StudioHostedLookAt } from '@nexgile/platform-client'
import { formatDateTime } from '../../../format'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../../pages/page-headings'
import { SecondaryButton } from '../../../pages/page-parts'
import { serverNow } from '../../../server-clock'
import { statusOf } from '../../../shell/errors'
import { LoadingRows } from '../../../shell/LoadingState'
import NotFoundPage from '../../../shell/NotFoundPage'
import { usePageHeadingFocus } from '../../../shell/page-heading'
import { ShellLink } from '../../../shell/ShellLink'
import { useShellTitle } from '../../../shell/titles'
import { Problem, SaidHere } from '../../changes/parts'
import { useKeptAnswer, useRead } from '../../changes/use-read'
import type { StudioClient } from '../../home-store'
import { CARD, SECTION_TITLE, STUDIO_PAGE } from '../../layout'
import { FIELD, useStep } from '../../release/parts'
import { Refused } from '../real/form'
import { seesOf, watchProblem } from './words'

const problemOf = (_: unknown, error: unknown) => watchProblem(error)
const WORDS: Readonly<Record<StudioHostedLookAt, string>> = {
  numbers: 'studio.hosted.inside.numbers', log: 'studio.hosted.inside.log', runs: 'studio.hosted.inside.runs', run: 'studio.hosted.inside.run', conversations: 'studio.hosted.inside.conversations', conversation: 'studio.hosted.inside.conversation',
}
interface Asked {
  what: StudioHostedLookAt
  area?: string
  id?: string
}
interface Entry {
  id: string
  about: string
}
/** The runs or conversations of a list, to go on from. The text itself stands below as it came. */
export function entriesIn(what: StudioHostedLookAt, text: string): Entry[] {
  if (what !== 'runs' && what !== 'conversations') return []
  try {
    const all = (JSON.parse(text) as Record<string, unknown>)[what]
    if (!Array.isArray(all)) return []
    return all.flatMap((one: Record<string, unknown>) => (typeof one?.id === 'string' ? [{ id: one.id, about: [one.agent, one.state].filter((said) => typeof said === 'string').join(' · ') }] : []))
  } catch {
    // longer than one look shows
    return []
  }
}

export function InsidePage({ client, doorId, back }: { client: StudioClient; doorId: string; back: string }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  useShellTitle('studio.hosted.operators.title')
  const read = useCallback((signal: AbortSignal) => client.call('me.hosted.doors', {}, { signal }), [client])
  const answer = useRead(read)
  const { value, error } = useKeptAnswer(answer)
  const door = value?.doors.find(({ id }) => id === doorId)
  const [area, setArea] = useState('')
  const [seen, setSeen] = useState<{ asked: Asked; look: HostedLookInside } | null>(null)
  const { busy, error: refused, run } = useStep(answer.again, problemOf)
  const entries = useMemo(() => (seen ? entriesIn(seen.asked.what, seen.look.text) : []), [seen])
  // its hours are over, or somebody ended it: then what was read with it goes from the screen too
  const isOver = value !== null && !door
  const until = door?.state === 'open' ? door.until : null
  const { again } = answer
  useEffect(() => {
    if (!until) return
    return afterMs(Math.max(Date.parse(until) - serverNow(), 0) + 1_000, again)
  }, [until, again])
  if ((error !== null && statusOf(error) === 404) || (isOver && !seen)) return <NotFoundPage />
  const inArea = area || door?.areas[0] || ''
  const look = (asked: Asked, after?: string) => void run(asked.what, async () => {
    const { what, area: of, id } = asked
    setSeen({ asked, look: await client.call('me.hosted.look', { params: { doorId }, query: { what, ...(of && { area: of }), ...(id && { id }), ...(after && { after }) } }) })
    // it was opened meanwhile, or it closes soon
    again()
  })
  const button = (asked: Asked, isOn = seen?.asked.what === asked.what) => (
    <SecondaryButton key={asked.what} onClick={() => look(asked)} disabled={busy !== null} aria-pressed={isOn} className="min-h-10 aria-pressed:border-accent aria-pressed:text-accent" data-hosted-look={asked.what}>{busy === asked.what ? t('studio.runtimes.busy') : t(WORDS[asked.what])}</SecondaryButton>
  )
  return (
    <div className={`${STUDIO_PAGE} mx-auto max-w-7xl`} data-hosted-inside={doorId} data-ready={door ? '' : undefined}>
      <header className="flex min-w-0 max-w-5xl flex-col items-start gap-3">
        <ShellLink href={back} className={PROJECT_BACK}><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.hosted.operators.title')}</ShellLink>
        <div className="flex min-w-0 flex-col gap-1">
          <h1 ref={heading} tabIndex={-1} dir="auto" className={PAGE_TITLE}>{door?.organization ?? t('studio.hosted.inside.title')}</h1>
          <p className={PAGE_DESCRIPTION}>{t('studio.hosted.inside.about')}</p>
        </div>
      </header>
      {error !== null && <Problem error={error} onRetry={answer.again} reading={answer.reading} />}
      {!value && error === null && <LoadingRows label={t('studio.hosted.operators.loading')} />}
      {door && (
        <section aria-labelledby="hosted-inside-key" className={`${CARD} text-label`} data-door-state={door.state}>
          <h2 id="hosted-inside-key" dir="auto" className={SECTION_TITLE}>{door.reason}</h2>
          <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{seesOf(t, door)}</p>
          <p className="text-label-sm text-secondary">{door.state === 'open' && door.until ? t('studio.hosted.operators.until', { time: formatDateTime(door.until) }) : t('studio.hosted.operators.waits')}</p>
          <div role="group" aria-label={t('studio.hosted.inside.look')} className="flex min-w-0 flex-wrap items-end gap-2">
            {button({ what: 'numbers' })}{button({ what: 'log' })}
            {door.withTexts && (
              <>
                <label className="flex min-w-0 flex-col gap-1 text-label-sm font-medium">{t('studio.hosted.inside.area')}
                  <select value={inArea} disabled={busy !== null} onChange={(event) => setArea(event.target.value)} className={`${FIELD} h-10 max-w-full`} data-hosted-inside-area="">{door.areas.map((one) => <option key={one} value={one}>{one}</option>)}</select>
                </label>
                {button({ what: 'runs', area: inArea })}{button({ what: 'conversations', area: inArea })}
              </>
            )}
          </div>
          <Refused error={refused} words={watchProblem} />
        </section>
      )}
      <SaidHere>{isOver && <p data-hosted-inside-over="">{t('studio.hosted.inside.over')}</p>}</SaidHere>
      <SaidHere>{!isOver && seen && <p className="text-label-sm text-secondary" data-hosted-seen={seen.asked.what}>{t('studio.hosted.inside.seen', { what: t(WORDS[seen.asked.what]), time: formatDateTime(seen.look.at) })}</p>}</SaidHere>
      {!isOver && seen && (
        <section aria-label={t(WORDS[seen.asked.what])} className={`${CARD} text-label`}>
          {entries.length > 0 && (
            <ul role="list" className="flex min-w-0 flex-col gap-1">
              {entries.map(({ id, about }) => (
                <li key={id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                  <SecondaryButton onClick={() => look({ what: seen.asked.what === 'runs' ? 'run' : 'conversation', id, ...(seen.asked.area && { area: seen.asked.area }) })} disabled={busy !== null} className="min-h-9 !px-3 font-mono !text-label-sm max-sm:min-h-10" data-hosted-open={id}>{id}</SecondaryButton>
                  <span dir="auto" className="text-label-sm text-secondary wrap-anywhere">{about}</span>
                </li>
              ))}
            </ul>
          )}
          <pre dir="auto" tabIndex={0} aria-label={t(WORDS[seen.asked.what])} className="max-h-[60vh] min-w-0 overflow-auto rounded-lg border border-border bg-sunken p-3 font-mono text-label-sm whitespace-pre-wrap wrap-anywhere outline-none focus-visible:ring-2 focus-visible:ring-accent" data-hosted-text="">{seen.look.text}</pre>
          {seen.look.next && <SecondaryButton onClick={() => look(seen.asked, seen.look.next!)} disabled={busy !== null} className="min-h-10 self-start" data-hosted-action="lookOn">{busy ? t('studio.runtimes.busy') : t('studio.hosted.inside.more')}</SecondaryButton>}
        </section>
      )}
    </div>
  )
}
