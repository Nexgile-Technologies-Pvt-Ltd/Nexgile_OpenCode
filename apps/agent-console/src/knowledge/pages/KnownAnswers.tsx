/** Questions with a known answer (KBS-5): how many of them find it, with the settings of the base and with others side by side. */
import { useEffect, useId, useRef } from 'react'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { momentIn } from '../../ui/time.ts'
import { measurementPath, questionsPath } from '../address.ts'
import { isSame, isSomething, type Measured, type Measurement, type Tries } from '../testing.ts'
import { useAct } from './act.tsx'
import type { OfBase } from './BasePage.tsx'
import { WaysTable } from './WaysTable.tsx'

const OPEN_EVERY_MS = 1_500

export function KnownAnswers({ of: { area, base }, marks, tries, onTry }: { of: OfBase; /** How often somebody has said here what is right, and so how many times the numbers of the questions are older than the page. */ marks: number; /** What this person has written into the settings, and not kept. It is measured beside the others. */ tries: Tries; onTry(tries: Tries): void }) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  const id = useId()
  const params = { area: area.id, base: base.id }
  const known = useAnswer('knowledge_bases.measured', { params }, { every: (last) => (last?.newest?.state === 'open' ? OPEN_EVERY_MS : 30_000) })
  const questions = useAnswer('knowledge_bases.questions', { params, query: { limit: 1 } })
  useEffect(() => {
    if (marks > 0) void questions.refresh()
  }, [marks])
  const version = useRef(base.inUse)
  useEffect(() => {
    // another version answers now, so the numbers are of an older one
    if (version.current !== base.inUse) void known.refresh()
    version.current = base.inUse
  }, [base.inUse])
  const act = useAct(known)
  const { data } = known
  const counts = questions.data?.counts
  const run = (): Promise<void> => {
    const before = data?.newest?.number ?? 0
    return act.run(
      () => client('knowledge_bases.measure', { params, body: isSomething(tries) ? { compare: tries } : {} }),
      { isDone: ({ newest }) => (newest?.number ?? 0) > before, said: t('bases.known.runs') },
    )
  }
  const newest = data?.newest ?? null
  const isOpen = newest?.state === 'open'
  // one that is under way has no numbers yet, so those of the one before stay
  const shown = isOpen ? data!.complete : newest
  const isTooMany = data !== undefined && isSomething(tries) && data.compared.length >= data.most && !data.compared.some((one) => isSame(one.tries, tries))
  return (
    <section aria-labelledby={id} className="rounded-lg border bg-paper p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id={id} className="text-label-lg font-semibold">
          {t('bases.known.title')}
        </h2>
        {data && counts && counts.marked > 0 && (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-label text-secondary">
              {t('bases.known.count', { count: counts.marked })}
              {shown && ` · ${t('bases.known.onVersion', { version: shown.version })}`}
            </p>
            {isOpen ? null : (
              <Button disabled={act.isBusy || isTooMany} aria-describedby={isTooMany ? `${id}-many` : undefined} onClick={() => void run()}>
                {t(newest ? 'bases.known.again' : 'bases.known.first')}
              </Button>
            )}
          </div>
        )}
      </div>
      <KnownPart known={known} isSecond>
        {data && (
          <div className="space-y-3">
            {act.trouble}
            {isTooMany && (
              <p id={`${id}-many`} className="text-label font-medium">
                {t('bases.known.tooManyWays', { most: data.most })}
              </p>
            )}
            {data.worse && <Worse area={area.id} base={base.id} worse={data.worse} />}
            {isOpen && <Progress measurement={newest} isBusy={act.isBusy} onStop={() => void act.run(() => client('knowledge_bases.stop_measuring', { params: { ...params, number: newest.number } }), { isDone: (now) => now.newest?.number !== newest.number || now.newest.state !== 'open', said: t('bases.known.stopped') })} />}
            {counts && counts.marked === 0 && !newest && <p className="max-w-prose text-label text-secondary">{t('bases.known.none')}</p>}
            {counts && counts.marked === 0 && newest && <p className="max-w-prose text-label text-secondary">{t('bases.known.noneMarked')}</p>}
            {shown && (
              <>
                <WaysTable measurement={shown} now={data} onTry={onTry} isBusy={act.isBusy} onTakeOut={(key) => void act.run(() => client('knowledge_bases.compare_no_more', { params: { ...params, key } }), { isDone: ({ compared }) => !compared.some((one) => one.key === key), said: t('bases.known.way.takenOut') })} />
                <p className="text-label text-secondary">
                  {t(shown.why === 'asked' ? 'bases.known.asked' : 'bases.known.itself', { at: momentIn(language, Date.parse(shown.at), base.timeZone) })}
                  {!isOpen && shown.version !== data.inUse && ` ${t('bases.known.older', { version: data.inUse })}`}
                </p>
                <NotCounted area={area.id} base={base.id} measurement={shown} />
              </>
            )}
            <p className="flex flex-wrap items-center gap-3">
              {/* where nobody has marked anything yet, the next step is the list and not a number */}
              <LinkButton to={questionsPath(area.id, base.id)}>{counts && counts.known > 0 ? t('bases.known.all', { count: counts.known }) : t('bases.known.bringThem')}</LinkButton>
              {shown && <LinkButton to={measurementPath(area.id, base.id, shown.number)}>{t('bases.known.each')}</LinkButton>}
              {counts && counts.drafts > 0 && (
                <Link to={questionsPath(area.id, base.id, { state: 'draft' })} className="text-label font-medium underline underline-offset-2 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
                  {t('bases.known.drafts', { count: counts.drafts })}
                </Link>
              )}
            </p>
          </div>
        )}
      </KnownPart>
    </section>
  )
}

/** The last change of the base has made it worse. The owner has an email about it. */
export function Worse({ area, base, worse: { number, version, lost, won } }: { area: string; base: string; worse: NonNullable<Measured['worse']> }) {
  const { t } = useTexts()
  return (
    <Notice kind="bad" title={t('bases.worse', { version })}>
      <p>
        {t('bases.worse.lost', { count: lost })} {won > 0 && t('bases.worse.won', { count: won })}{' '}
        <Link to={measurementPath(area, base, number, { only: 'lost' })} className="font-medium underline underline-offset-2 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
          {t('bases.worse.which')}
        </Link>
      </p>
    </Notice>
  )
}

/** A measurement under way, and the way to end it. */
export function Progress({ measurement: { version, done, total, again }, isBusy, onStop }: { measurement: Measurement; isBusy: boolean; onStop(): void }) {
  const { t } = useTexts()
  const name = t('bases.known.running', { version })
  const text = t('bases.known.running.done', { done, count: total })
  return (
    <Notice title={name}>
      <div role="progressbar" aria-label={name} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-valuetext={text} className="my-2 h-1.5 overflow-hidden rounded-full bg-fill-selected">
        <div className="h-full bg-accent-solid motion-safe:transition-[width]" style={{ width: `${total === 0 ? 0 : Math.round((done / total) * 100)}%` }} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p>
          {text} {again > 0 && t('bases.known.running.again')}
        </p>
        <Button disabled={isBusy} onClick={onStop}>
          {t('bases.known.stop')}
        </Button>
      </div>
    </Notice>
  )
}

/** Which questions are not in the numbers, and why. */
export function NotCounted({ area, base, measurement: { number, state, ways, done, total } }: { area: string; base: string; measurement: Measurement }) {
  const { t } = useTexts()
  const { gone = 0, notMarked = 0, lacking = 0 } = ways[0]?.numbers ?? {}
  if (gone + notMarked + lacking === 0 && (state === 'done' || state === 'open')) return null
  return (
    <ul className="space-y-1 text-label">
      {(state === 'stopped' || state === 'failed') && (
        <li>
          <Pill tone="bad">{t('bases.known.notComplete')}</Pill> {t(state === 'stopped' ? 'bases.known.notComplete.stopped' : 'bases.known.notComplete.failed', { done, count: total })}
        </li>
      )}
      {gone > 0 && (
        <li>
          {t('bases.known.gone', { count: gone })}{' '}
          <Link to={measurementPath(area, base, number, { only: 'gone' })} className="font-medium underline underline-offset-2 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
            {t('bases.worse.which')}
          </Link>
        </li>
      )}
      {notMarked > 0 && <li>{t('bases.known.notMarked', { count: notMarked })}</li>}
      {lacking > 0 && <li>{t('bases.known.lacking', { count: lacking })}</li>}
    </ul>
  )
}
