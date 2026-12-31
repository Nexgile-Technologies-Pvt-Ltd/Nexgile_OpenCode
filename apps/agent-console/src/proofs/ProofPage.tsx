/**
 * `checks-of-everything/<kind>/<name>`: "Check everything" of a database, an index, a model or a service that looks at texts (RDY-4, docs/agents/check-a-connection.md), for an
 * administrator of the area. It only reads, unless somebody lets it make an index of its own in an area and with a connection that are there for tests.
 */
import { useEffect, useRef, useState } from 'react'
import type { AreaOfMe } from '../pages/index.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../state/console.tsx'
import { type ActWords, useActWith } from '../ui/act.tsx'
import { AreaClock } from '../ui/AreaClock.tsx'
import { Button } from '../ui/Button.tsx'
import { ErrorWords } from '../ui/ErrorNotice.tsx'
import { Link } from '../ui/Link.tsx'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { KnownPart, Page } from '../ui/Page.tsx'
import { Pill } from '../ui/Pill.tsx'
import { longDateIn } from '../ui/time.ts'
import { useFocusAfterDrawing } from '../ui/use-focus.ts'
import { useHeard } from '../ui/Voice.tsx'
import { isAtWork, leftWords } from '../systems/check/words.ts'
import { type ProofKind, proofsPath } from './address.ts'
import { BeginProof } from './BeginProof.tsx'
import { LeftThere } from './LeftThere.tsx'
import { ProofAtWork } from './ProofAtWork.tsx'
import { ProofResults } from './ProofResults.tsx'
import { KindsTried, OnTheCommandLine } from './Tried.tsx'
import { countsOf, endWords, refusedKey } from './words.ts'

/** While it runs, somebody waits for the next line. */
const AT_WORK_MS = 1_500
const USUAL_MS = 30_000

export function ProofPage({ area, kind, name }: { area: AreaOfMe; kind: ProofKind; name: string }) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  usePlace()
  const params = { area: area.id, kind, name }
  const known = useAnswer('proofs.look', { params }, { every: (last) => (isAtWork(last?.last) ? AT_WORK_MS : USUAL_MS) })
  const list = useAnswer('proofs.list', { params: { area: area.id } })
  const words: ActWords = { unsure: 'connections.check.unsure', refused: (error) => <Refused error={error} /> }
  const [begin, other] = [useActWith(known, words), useActWith(known, words)]
  const [isOpen, setOpen] = useState(false)
  const focus = useFocusAfterDrawing()
  const heading = useRef<HTMLHeadingElement>(null)
  const last = known.data?.last ?? null
  const can = known.data?.can ?? null
  const title = can?.title ?? t(`proofs.kind.${kind}`)
  const goesOn = isAtWork(last)
  const toHeading = () => focus(() => heading.current)
  // whoever does not see the page hears that it is over, and what came of it
  const said = (): string => (last === null || goesOn ? '' : [endWords(texts, last, title), t('proofs.counts', countsOf(last.now?.results ?? [])), leftWords(texts, last)].filter((one) => one !== null).join(' '))
  useHeard(() => (known.data === undefined ? null : said()), { when: last === null || goesOn ? '' : `${last.id} ${last.endedAt} ${last.left.length}`, isAside: true })
  const wasOn = useRef(goesOn)
  useEffect(() => {
    if (wasOn.current && !goesOn) void list.refresh()
    // somebody else was quicker: their results are what this page shows then, and no form
    if (goesOn) setOpen(false)
    wasOn.current = goesOn
  }, [goesOn])
  const back = (
    <Link to={proofsPath(area.id)} className="inline-flex min-h-8 items-center gap-1 text-label underline-offset-2 hover:underline pointer-coarse:min-h-11">
      <span aria-hidden>←</span> {t(`proofs.kinds.${kind}`)}
    </Link>
  )
  const frame = { title: t('proofs.title'), open: visible(name), above: back }
  if (known.error?.status === 404)
    return (
      <Page {...frame}>
        <Notice>{t('proofs.gone')}</Notice>
      </Page>
    )
  const triedAt = known.data?.triedAt ?? null
  return (
    <Page {...frame} known={known} actions={triedAt !== null && <Pill tone="good">{t('proofs.last.checked', { day: longDateIn(language, Date.parse(triedAt), known.data?.timeZone) })}</Pill>}>
      <p className="-mt-3 mb-4 max-w-3xl text-secondary sm:-mt-5">{t(`proofs.what.${kind}`)}</p>
      {known.data && can && (
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,8fr)_minmax(0,5fr)]">
          <div className="min-w-0 space-y-4">
            {last && goesOn && (
              <ProofAtWork
                heading={heading}
                system={title}
                last={last}
                act={other}
                onGone={toHeading}
                onStop={() => void other.run(() => client('proofs.stop', { params, body: { id: last.id } }), { isDone: (now) => now.last?.id !== last.id || now.last.isStopAsked || !isAtWork(now.last), said: t('connections.check.stops') })}
              />
            )}
            {last && <ProofResults heading={goesOn ? undefined : heading} of={{ area: area.id, kind, name, title }} last={last} timeZone={known.data.timeZone} />}
            {last && last.left.length > 0 && (
              <LeftThere
                last={last}
                act={other}
                onAgain={() =>
                  void other.run(() => client('proofs.clean_up', { params, body: { id: last.id } }), {
                    isDone: ({ last: now }) => now?.id !== last.id || isAtWork(now) || now.left.length === 0, said: t('connections.check.left.begun'), onDone: toHeading,
                  })
                }
              />
            )}
            {goesOn ? null : last && !isOpen ? (
              <Button onClick={() => setOpen(true)}>{t('connections.check.again')}</Button>
            ) : (
              <BeginProof
                kind={kind}
                can={can}
                lastSchema={last?.given.schema ?? null}
                act={begin}
                hasFocus={isOpen}
                onBegin={(body) =>
                  void begin.run(() => client('proofs.begin', { params, body }), {
                    isDone: (now) => now.last?.id === body.id, said: t('connections.check.begun'),
                    onDone: () => {
                      setOpen(false)
                      toHeading()
                    },
                  })
                }
              />
            )}
            <AreaClock timeZone={known.data.timeZone} />
          </div>
          <div className="min-w-0 space-y-4">
            <OnTheCommandLine kind={kind} system={can.system} />
            <KnownPart known={list} isSecond>
              {list.data && <KindsTried area={area.id} known={list.data} open={{ kind, name }} />}
            </KnownPart>
          </div>
        </div>
      )}
    </Page>
  )
}

/** Why the Runtime did not do it, in the words of these pages where it is a reason of a check. */
function Refused({ error }: { error: Parameters<ActWords['refused']>[0] }) {
  const { t } = useTexts()
  const words = refusedKey(error.reason)
  return words === null ? <ErrorWords error={error} /> : <Notice kind="bad">{t(words)}</Notice>
}
