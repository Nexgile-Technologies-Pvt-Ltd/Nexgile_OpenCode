/**
 * `connections/ready/<system>/check?connection=<name>`: "Check everything" (RDY-3, docs/agents/check-a-connection.md). The whole round with the account of a connection,
 * for an administrator of the area. It only reads, unless somebody lets it change something in an area and with a connection that are there for tests.
 */
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import { useEffect, useRef, useState } from 'react'
import { withLateTexts } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { type ActWords, useActWith } from '../../ui/act.tsx'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { Button } from '../../ui/Button.tsx'
import { CopyText } from '../../ui/CopyText.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { useHeard } from '../../ui/Voice.tsx'
import { checkPath, systemPath } from '../address.ts'
import { NoConnection } from '../pages/NoConnection.tsx'
import { Checked } from '../parts.tsx'
import { type Connected, connectedIn } from '../state.ts'
import { BeginCheck } from './BeginCheck.tsx'
import { LeftOver } from './LeftOver.tsx'
import { Results } from './Results.tsx'
import { Running } from './Running.tsx'
import { countsOf, endWords, isAtWork, leftWords, mayChange, refusedKey } from './words.ts'

/** It stands below the command and has texts of its own, so the page does not wait for it. */
const TRIED = { path: 'proofs/tried', load: async () => (await withLateTexts(import('../../proofs/Tried.tsx'), 'connections.check', 'proofs')).KindsTried }
/** While it runs, somebody waits for the next line. */
const AT_WORK_MS = 1_500
const USUAL_MS = 30_000

export interface OfCheck {
  area: string
  app: AppDescription
  connection: string
}

export function CheckPage({ area, app }: { area: AreaOfMe; app: AppDescription }) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const isAdministrator = area.roles.includes('administrator')
  const known = useAnswer('connections.list', { params: { area: area.id } }, { waits: !isAdministrator })
  const connections = connectedIn(known.data?.connections ?? []).filter(({ ready }) => ready.app === app.id)
  const wanted = address.query().get('connection')
  const chosen = connections.find(({ name }) => name === wanted) ?? (wanted === null ? connections[0] : undefined) ?? null
  const back = (
    <Link to={systemPath(area.id, app.id, { connection: chosen?.name ?? null })} className="inline-flex min-h-8 items-center gap-1 text-label underline-offset-2 hover:underline pointer-coarse:min-h-11">
      <span aria-hidden>←</span> {app.name}
    </Link>
  )
  const isFree = app.sign_in.none !== undefined
  const frame = { title: t('connections.check'), of: app.name, above: back }
  if (!isAdministrator) return <Page {...frame}>{t('connections.check.notYours')}</Page>
  return (
    <Page {...frame} known={known} actions={<Checked at={chosen?.checkedAt} timeZone={known.data?.timeZone} isFree={isFree} />}>
      <p className="-mt-3 mb-4 max-w-3xl text-secondary sm:-mt-5">{mayChange(app) ? t('connections.check.what') : t('connections.check.what.reads', { system: app.name })}</p>
      {connections.length > 1 && (
        <label className="mb-4 block w-full text-label sm:w-72">
          <span className="mb-1 block text-secondary">{t('connections.choose')}</span>
          <select value={chosen?.name ?? ''} onChange={(event) => address.go(checkPath(area.id, app.id, event.target.value), { replace: true })} className={FIELD}>
            {chosen === null && <option value="" />}
            {connections.map(({ name }) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
      )}
      {chosen === null ? <NoConnection area={area.id} app={app} /> : <OneCheck key={chosen.name} area={area.id} app={app} connection={chosen} refreshList={known.refresh} />}
    </Page>
  )
}

function OneCheck({ area, app, connection: { name: connection }, refreshList }: { area: string; app: AppDescription; connection: Connected; refreshList(): Promise<void> }) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const params = { area, connection }
  const known = useAnswer('connections.check.look', { params }, { every: (last) => (isAtWork(last?.last) ? AT_WORK_MS : USUAL_MS) })
  const words: ActWords = { unsure: 'connections.check.unsure', refused: (error) => <Refused error={error} /> }
  const [begin, other] = [useActWith(known, words), useActWith(known, words)]
  const [isOpen, setOpen] = useState(false)
  const focus = useFocusAfterDrawing()
  const heading = useRef<HTMLHeadingElement>(null)
  const last = known.data?.last ?? null
  const can = known.data?.can ?? null
  const goesOn = isAtWork(last)
  const of: OfCheck = { area, app, connection }
  const toHeading = () => focus(() => heading.current)
  const counts = countsOf(last?.now?.results ?? [])
  // whoever does not see the page hears that it is over, and what came of it
  const said = (): string => (last === null || goesOn ? '' : [endWords(texts, last, app.name), t('connections.check.counts', counts), leftWords(texts, last)].filter((one) => one !== null).join(' '))
  useHeard(() => (known.data === undefined ? null : said()), { when: last === null || goesOn ? '' : `${last.id} ${last.endedAt} ${last.left.length}`, isAside: true })
  const wasOn = useRef(goesOn)
  useEffect(() => {
    // the day beside the heading comes from the list
    if (wasOn.current && !goesOn) void refreshList()
    // somebody else was quicker: their results are what this page shows then, and no form
    if (goesOn) setOpen(false)
    wasOn.current = goesOn
  }, [goesOn])
  return (
    <KnownPart known={known} isSecond>
      {known.data && (
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,8fr)_minmax(0,5fr)]">
          <div className="min-w-0 space-y-4">
            {can?.isMadeUp && <Notice>{t('connections.check.madeUp', { system: app.name })}</Notice>}
            {last && goesOn && (
              <Running
                heading={heading}
                app={app}
                last={last}
                act={other}
                onGone={toHeading}
                onStop={() => void other.run(() => client('connections.check.stop', { params, body: { id: last.id } }), { isDone: (now) => now.last?.id !== last.id || now.last.isStopAsked || !isAtWork(now.last), said: t('connections.check.stops'), onDone: toHeading })}
                onAnswer={(question, does) => void other.run(() => client('connections.check.answer', { params, body: { id: last.id, question, does } }), { isDone: ({ last: now }) => now?.question?.number !== question || now.question.isAgreed, said: t(does ? 'connections.check.looksFor' : 'connections.check.goesOn') })}
              />
            )}
            {last && <Results heading={goesOn ? undefined : heading} of={of} last={last} asks={can?.asks ?? []} timeZone={known.data.timeZone} />}
            {last && last.left.length > 0 && (
              <LeftOver
                app={app}
                last={last}
                act={other}
                onAgain={() => void other.run(() => client('connections.check.clean_up', { params, body: { id: last.id } }), { isDone: ({ last: now }) => now?.id !== last.id || isAtWork(now) || now.left.length === 0, said: t('connections.check.left.begun'), onDone: toHeading })}
              />
            )}
            {goesOn ? null : can === null ? (
              <Notice>{t('connections.check.no.no_round')}</Notice>
            ) : last && !isOpen ? (
              <Button onClick={() => setOpen(true)}>{t('connections.check.again')}</Button>
            ) : (
              <BeginCheck
                of={of}
                can={can}
                act={begin}
                hasFocus={isOpen}
                onBegin={(body) =>
                  void begin.run(() => client('connections.check.begin', { params, body }), {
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
            <OnTheCommandLine app={app.id} isFree={app.sign_in.none !== undefined} />
            <Others area={area} />
          </div>
        </div>
      )}
    </KnownPart>
  )
}

/** Why the Runtime did not do it, in the words of these pages where it is a reason of a check. */
function Refused({ error }: { error: Parameters<ActWords['refused']>[0] }) {
  const { t } = useTexts()
  const words = refusedKey(error.reason)
  return words === null ? <ErrorWords error={error} /> : <Notice kind="bad">{t(words)}</Notice>
}

/** The databases, indexes, models and checks of texts have the same button, each on a page of its own. */
function Others({ area }: { area: string }) {
  const known = useAnswer('proofs.list', { params: { area } })
  return (
    <KnownPart known={known} isSecond>
      {known.data && <OpenPage page={TRIED} area={area} known={known.data} />}
    </KnownPart>
  )
}

function OnTheCommandLine({ app, isFree }: { app: string; isFree: boolean }) {
  const { t } = useTexts()
  return (
    <section aria-labelledby="command" className="min-w-0 space-y-3 rounded-lg border bg-paper px-4 py-4">
      <h2 id="command" className="text-label-lg font-semibold">
        {t('connections.check.command')}
      </h2>
      <p className="text-label">{t('connections.check.command.what')}</p>
      <CopyText text={`bun run connection:prove ${app}`} name={t('connections.check.command')} label={t('connections.check.command.copy')} copied="connections.check.command.copied" notCopied="connections.check.command.notCopied" />
      <ul className="list-disc space-y-1 ps-5 text-label text-secondary">
        {isFree ? <li>{t('connections.check.command.free')}</li> : (
          <>
            <li>{t('connections.check.command.asks')}</li>
            <li>{t('connections.check.command.secret')}</li>
          </>
        )}
        <li>{t('connections.check.command.writes')}</li>
      </ul>
    </section>
  )
}
