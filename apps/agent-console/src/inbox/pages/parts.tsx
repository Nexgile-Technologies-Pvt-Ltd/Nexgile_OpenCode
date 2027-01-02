/** Small parts that the pages of the inbox share. */
import type { Answer } from '../../api/client.ts'
import { useId, type ReactNode } from 'react'
import { areaPath } from '../../state/address.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { caseInWords } from '../../runs/name.ts'
import { isOfCall } from '../../runs/of-call.ts'
import { PartOf } from '../../runs/pages/PartOf.tsx'
import type { Times } from '../../runs/times.ts'
import { API_ROUTES } from '../../api/routes.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { kindsInWords } from '../../pages/kinds.ts'
import { Button } from '../../ui/Button.tsx'
import { Link } from '../../ui/Link.tsx'
import { aheadIn } from '../../ui/time.ts'
import { visible } from '../../ui/outside.ts'
import type { Approval } from '../words.ts'

/** What the pages get from `src/pages/Inbox.tsx`. */
export interface InboxPlace {
  area: Pick<AreaOfMe, 'id' | 'roles' | 'features' | 'classes'>
  me: { id: string; name: string; email?: string | null }
  /** The search of the list from which the person came, with its "?": "back" and "the next one" keep to it. */
  search: string
  /** Opens the next one that waits for the person, with a sentence about the last. `done`: what is not to be opened. */
  goOn(text: string, done: readonly string[]): Promise<void>
}

/** That the person reads what the model did not. Nothing where nothing was hidden. */
export function TrueValues({ kinds }: { kinds: Approval['trueValues'] }) {
  const texts = useTexts()
  if (kinds.length === 0) return null
  return <p className="text-label text-secondary">{texts.t('inbox.trueValues', { kinds: kindsInWords(texts, kinds) })}</p>
}

/** `also`: the ids of what tells it apart from another one with this title, for whoever listens. */
export function Section({ title, also = '', children }: { title: string; also?: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={`${id} ${also}`.trim()}>
      <h2 id={id} className="mb-2 text-label-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  )
}

/** The case, with the way to its run for whoever may open it. */
export function CaseLine({ area, run }: Pick<InboxPlace, 'area'> & { run: Approval['run'] }) {
  const { t } = useTexts()
  const key = <bdi className="font-medium break-words">{visible(caseInWords(t, run, run.workflow.startsWith('chat:'), true))}</bdi>
  return (
    <p className="break-words">
      {t('inbox.case')}{' '}
      {run.mayOpen ? (
        <Link to={areaPath(area.id, 'runs', run.id)} className="underline underline-offset-2">
          {key}
        </Link>
      ) : (
        key
      )}
      <PartOf run={run} />
      {!isOfCall(run) && ` · ${run.package}`}
      {run.isTest && ` · ${t('runs.test')}`}
    </p>
  )
}

/** `Until 27 Dec 2026, 10:02 (in 2 days)`. `clock`: which part of the time has counted, where not every hour does. */
export function Until({ until, times, now, clock = null }: { until: string; times: Times; now: number; clock?: Answer<'questions.get'>['clock'] }) {
  const { t, language } = useTexts()
  const at = Date.parse(until)
  return (
    <>
      <time dateTime={until}>{t('inbox.until', { at: times.moment(until), ahead: aheadIn(language, at - now) })}</time>
      {clock !== null && <span className="text-secondary"> {t(`inbox.clock.${clock}`)}</span>}
    </>
  )
}

/** At the end of a page: the next one, and the list. */
export function Ways({ place, id }: { place: InboxPlace; id: string }) {
  const { t } = useTexts()
  const { address } = useConsole()
  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-subtle pt-4">
      <Button onClick={() => void place.goOn('', [id])}>{t('inbox.openNext')}</Button>
      <Button onClick={() => address.go(areaPath(place.area.id, 'inbox') + place.search)}>{t(address.get().kind === 'work' ? 'inbox.toAll' : 'inbox.toList')}</Button>
    </div>
  )
}
