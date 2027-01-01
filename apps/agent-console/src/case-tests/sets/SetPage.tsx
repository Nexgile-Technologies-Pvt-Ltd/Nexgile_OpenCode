/**
 * `areas/<area>/quality/test-sets/<set>`: tests out of many runs, from the draft to Studio. A program makes them, somebody looks at ten, then somebody else does, and then they go together.
 * `?test=<test>`: one of them is open. `?state=` and `?says=`: which runs stand below (EVA-6, docs/agents/case-tests.md#many-at-once).
 */
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { type ConsolePageProps } from '../../pages/index.ts'
import { NobodyElse } from '../../people/NobodyElse.tsx'
import { CARD } from '../../ui/card.ts'
import { filterOf } from '../../runs/filter.ts'
import { tagOf } from '../../runs/lengths.ts'
import { type Times, timesIn } from '../../runs/times.ts'
import { type Shown, useAnswer, useConsole, usePlace, useTexts, useWayOn } from '../../state/console.tsx'
import { useActWith } from '../../ui/act.tsx'
import { Button } from '../../ui/Button.tsx'
import { CopyText } from '../../ui/CopyText.tsx'
import { FIELD } from '../../ui/field.ts'
import { Lingers } from '../../ui/Lingers.tsx'
import { LinkButton } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { Said, useHeard } from '../../ui/Voice.tsx'
import { byName } from '../words.ts'
import { setPath, setsPath } from './address.ts'
import { OneTest } from './OneTest.tsx'
import { ACT_WORDS, Covered, LeftOutList, Making, Numbers, Refused, Ways } from './parts.tsx'
import { SetRuns } from './SetRuns.tsx'
import { kindOf, nowText } from './replaced.ts'
import { type CaseSet, leftOutOf, problemText, type SetPageOf } from './words.ts'

const MAKING_MS = 1_500
const EVERY_MS = 10_000
/** Each of 500 tests is looked through before they go. */
const LONGEST_MS = 60_000

export function SetPage({ area, me, rest }: ConsolePageProps) {
  const set = rest[1]!
  const { t } = useTexts()
  const { address, voice } = useConsole()
  const leadOn = useWayOn()
  usePlace()
  /** The name of the set that somebody is deleting: when the answer gets lost, the Runtime knows it no more. */
  const leaving = useRef<string | null>(null)
  const known = useAnswer('case_sets.get', { params: { area: area.id, set } }, { every: (last) => (last?.set.state === 'making' ? MAKING_MS : EVERY_MS) })
  const hasLeft = useRef(false)
  const onGone = (name: string): void => {
    // the page knew it before the answer came, and has said it
    if (hasLeft.current) return
    hasLeft.current = true
    voice.say(t('caseSets.heard.deleted', { name: visible(name) }))
    leadOn(setsPath(area.id), { replace: true, isByPerson: true })
  }
  const isGone = known.error?.status === 404
  useEffect(() => {
    if (isGone && leaving.current !== null) onGone(leaving.current)
  }, [isGone])
  return known.data ? <OneSet key={set} area={area} me={me} known={known} page={known.data} asked={address.query()} leaving={leaving} onGone={onGone} /> : (
    <Page title={t('caseSets.one')} above={<Ways area={area.id} />} {...(!isGone && { known })}>{isGone && <Notice>{t('caseSets.gone')}</Notice>}</Page>
  )
}

interface OneSetProps extends Pick<ConsolePageProps, 'area' | 'me'> {
  known: Shown<SetPageOf>
  page: SetPageOf
  asked: URLSearchParams
  leaving: { current: string | null }
  onGone(name: string): void
}

function OneSet({ area, me, known, page, asked, leaving, onGone }: OneSetProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { set, covers, look, may, why, timeZone } = page
  const [isRenaming, setRenaming] = useState(false)
  const id = useId()
  /** Back to the button that opened it: whoever has only the keyboard goes on from there. */
  const renamed = (): void => {
    setRenaming(false)
    document.getElementById(`${id}-rename`)?.focus()
  }
  const times = timesIn(language, timeZone, set.made.at, set.sentAt ?? set.agreed?.at ?? set.asked?.at ?? set.made.at)
  const test = asked.get('test')
  const filtered = Object.fromEntries(['state', 'says', 'after'].flatMap((name) => (asked.get(name) ? [[name, asked.get(name)!]] : [])))
  const pathOf = (more: Readonly<Record<string, string>>): string => setPath(area.id, set.id, more)
  const isMaking = set.state === 'making'
  const isMine = set.asked?.by.id === me.id
  useHeard(() => (isMaking ? null : t('caseSets.heard.made', { count: set.counts.made })), { when: isMaking, isAside: true })
  const out = leftOutOf(set.leftOut).reduce((sum, { count }) => sum + count, 0)
  const { filter, round } = set.chosen
  return (
    <Page
      title={visible(set.name)}
      above={<Ways area={area.id} round={round?.id ?? null} runs={filter === null ? null : filterOf(new URLSearchParams(filter))} />}
      actions={
        <div className="flex flex-wrap gap-2">
          {may.includes('rename') && <Button id={`${id}-rename`} aria-expanded={isRenaming} onClick={() => setRenaming(!isRenaming)}>{t('caseSets.rename')}</Button>}
          {may.includes('withdraw') && <Delete area={area.id} set={set} known={known} leaving={leaving} onGone={onGone} />}
        </div>
      }
    >
      <p className="-mt-2 mb-6 max-w-4xl text-secondary wrap-anywhere sm:-mt-5">
        {t('caseSets.by', { who: byName(texts, set.made), at: times.moment(set.made.at), package: visible(set.packageTitle ?? set.package) })}{round !== null && ` ${t(round.byReason ? 'caseSets.which.reason' : 'caseSets.which.round', { name: visible(round.name) })}`}
      </p>
      <KnownPart known={known}>
        <Lingers isShown={isRenaming}><Rename area={area.id} set={set} known={known} onDone={renamed} /></Lingers>
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-6">
            <Card title={t('caseSets.numbers', { count: set.runs })} data="set-numbers">
              {isMaking ? <Making set={set} /> : (
                <div className="space-y-3">
                  <Numbers set={set} pathOf={pathOf} />
                  {covers && <Covered covers={covers} />}
                </div>
              )}
              {out > 0 && (
                <details className="mt-3 text-label">
                  <summary className="inline-flex min-h-8 cursor-pointer items-center underline underline-offset-2 pointer-coarse:min-h-11">{t('caseSets.leftOut', { count: out })}</summary>
                  <LeftOutList leftOut={set.leftOut} />
                </details>
              )}
            </Card>
            {!isMaking && <Replaced set={set} />}
          </div>
          <div className="min-w-0 space-y-6">
            <Where page={page} times={times} isMine={isMine} area={area.id} />
            {!isMaking && set.counts.made > 0 && (
              <>
                {why !== null && set.state === 'draft' && set.returned && (
                  <Notice title={t('caseTests.returned', { who: byName(texts, set.returned), at: times.moment(set.returned.at) })}>
                    <bdi className="block whitespace-pre-wrap wrap-anywhere">{visible(why.text)}</bdi>
                    {test !== why.test && <LinkButton to={pathOf({ ...filtered, test: why.test })} className="mt-2">{t('caseSets.returned.look')}</LinkButton>}
                  </Notice>
                )}
                <Ten page={page} test={test} pathOf={(one) => pathOf({ ...filtered, test: one })} />
                {test !== null && <OneTest key={test} area={area.id} page={page} known={known} test={test} pathOf={(one) => pathOf(one === null ? filtered : { ...filtered, test: one })} />}
                <Steps area={area.id} page={page} known={known} test={test} isMine={isMine} />
              </>
            )}
            {!isMaking && <SetRuns area={area.id} set={set} asked={asked} open={test} pathOf={pathOf} />}
            <p className="text-label text-secondary">{t('runs.head.zone', { zone: timeZone })}</p>
          </div>
        </div>
      </KnownPart>
    </Page>
  )
}

function Card({ title, data, children }: { title: string; data: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} data-card={data} className={CARD}>
      <h2 id={id} className="mb-2 text-label-lg font-semibold">{title}</h2>
      {children}
    </section>
  )
}

/** How far it is, and who did what. */
function Where({ page: { set, may }, times, isMine, area }: { page: SetPageOf; times: Times; isMine: boolean; area: string }) {
  const texts = useTexts()
  const { t } = texts
  const { address } = useConsole()
  const { state, asked, agreed, sentAt, counts } = set
  const problem = state === 'making' ? null : problemText(texts, set)
  const isOff = may.length > 0 && ((state === 'draft' && !may.includes('change')) || (state === 'asked' && !isMine && !may.includes('agree')))
  return (
    <div className="space-y-3">
      <Said when={state} className="text-label text-secondary">
        {state === 'making' && t('caseSets.what.making')}
        {state === 'draft' && t(counts.made === 0 ? 'caseSets.what.none' : 'caseSets.what.draft')}
        {state === 'asked' && asked && t(isMine ? 'caseSets.asked.you' : 'caseSets.asked', { who: byName(texts, asked), at: times.moment(asked.at) })}
        {state === 'agreed' && agreed && asked && t('caseSets.agreed', { who: byName(texts, agreed), asked: byName(texts, asked), at: times.moment(agreed.at) })}
        {state === 'sent' && agreed && asked && t('caseSets.sent', { who: byName(texts, agreed), asked: byName(texts, asked), at: times.moment(sentAt ?? agreed.at) })}
      </Said>
      {state === 'agreed' && problem !== null && <Notice>{problem}</Notice>}
      {isOff && <Notice>{t('caseSets.off')}</Notice>}
      {state === 'asked' && isMine && (
        <div className="space-y-1">
          <p className="text-label">{t('caseSets.link')}</p>
          <CopyText text={new URL(address.base + setPath(area, set.id), globalThis.location.origin).href} name={t('caseSets.link.name')} label={t('caseTests.link.copy')} copied="caseTests.link.copied" notCopied="caseTests.link.copied.not" />
          <NobodyElse area={area} role="operator" />
        </div>
      )}
    </div>
  )
}

/** What was replaced before anything leaves the Runtime: the kind, how often, and what stands there now. */
function Replaced({ set }: { set: CaseSet }) {
  const texts = useTexts()
  const { t, language } = texts
  if (set.counts.made === 0) return null
  return (
    <Card title={t('caseSets.replaced')} data="replaced">
      {set.replaced.length === 0 ? <p className="text-label text-secondary">{t('caseTests.replaced.none')}</p> : (
        <Table label={t('caseSets.replaced')} isInCard columns={[{ id: 'kind', name: t('caseSets.replaced.kind') }, { id: 'places', name: t('caseSets.replaced.places'), className: 'w-16' }, { id: 'now', name: t('caseSets.replaced.now') }]}>
          {set.replaced.map((one) => (
            <Row key={one.kind} data-kind={one.kind}>
              <RowName>{kindOf(texts, one.kind)}</RowName>
              <Cell of="places" className="tabular-nums">{one.places.toLocaleString(tagOf(language))}</Cell>
              <Cell of="now">{nowText(texts, one, set.moved)}</Cell>
            </Row>
          ))}
        </Table>
      )}
      <p className="mt-2 text-label text-secondary">{t('caseSets.replaced.same')}</p>
    </Card>
  )
}

/** The tests that this person looks at before they go on, and which of them they have seen. */
function Ten({ page: { set, look, may }, test, pathOf }: { page: SetPageOf; test: string | null; pathOf(test: string): string }) {
  const { t } = useTexts()
  if (look.need === 0 || !['draft', 'asked'].includes(set.state)) return null
  const first = look.tests.find((one) => !look.seen.includes(one)) ?? null
  const isTheirs = may.includes('change') || may.includes('agree')
  return (
    <div data-ten className="space-y-2 text-label">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {test === null && <LinkButton look={first !== null && isTheirs ? 'main' : 'usual'} to={pathOf(first ?? look.tests[0]!)}>{t(look.done === 0 ? 'caseSets.look' : first === null ? 'caseSets.look.again' : 'caseSets.look.on', { count: look.need })}</LinkButton>}
        <Said when={look.done} className="text-secondary tabular-nums">{t('caseSets.look.done', { count: look.need, done: look.done })}</Said>
      </div>
      <nav aria-label={t('caseSets.look.tests')}>
        <ul className="flex flex-wrap gap-1.5">
          {look.tests.map((one, at) => {
            const isSeen = look.seen.includes(one)
            return (
              <li key={one}>
                <LinkButton to={pathOf(one)} aria-current={one === test ? 'true' : undefined} aria-label={t(isSeen ? 'caseSets.look.one.seen' : 'caseSets.look.one', { at: at + 1 })} className={`min-w-9 justify-center tabular-nums ${one === test ? 'border-accent! bg-accent-tint! font-semibold' : ''}`}>
                  {at + 1}{isSeen && <span aria-hidden> ✓</span>}
                </LinkButton>
              </li>
            )
          })}
        </ul>
      </nav>
    </div>
  )
}

interface StepsProps {
  area: string
  page: SetPageOf
  known: Shown<SetPageOf>
  /** The one that stands open: at it somebody sees what is not right yet. */
  test: string | null
  isMine: boolean
}

const Failed = ({ failure: { error, isHeard } }: { failure: Failure }) => {
  const { t } = useTexts()
  return error === null ? <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'caseSets.unsure')}</Notice> : <Refused error={error} />
}

/** What this person does with it: send it on, agree, or send it back. */
function Steps({ area, page: { set, look, may }, known, test, isMine }: StepsProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const id = useId()
  /** What the person had before them when they opened a dialog. Nobody agrees to something that came later, without a look at it. */
  const seen = useRef(set.revision)
  const params = { area, set: set.id }
  const refresh = (): void => void known.refresh()
  const mayAsk = may.includes('change') && set.counts.made > 0
  const mayGoOn = look.done >= look.need
  // the sentence that says how far it is changes, and is read out
  const shared = { at: known.at, refresh, onOpen: () => void (seen.current = set.revision), failed: (failure: Failure) => <Failed failure={failure} />, goesAway: true, said: () => null, onDone: refresh }
  const offBecause = mayGoOn ? null : `${id}-first`
  if (!mayAsk && !may.includes('agree') && !may.includes('return')) return null
  return (
    <div data-steps className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {mayAsk && (
          <ReasonDialog
            {...shared} look={mayGoOn ? 'main' : 'usual'} offBecause={offBecause} label={t('caseTests.send')} title={t('caseSets.ask.title')} confirm={t('caseTests.send')} confirmLook="main" reasonLabel={null}
            send={() => client('case_sets.ask', { params, body: { revision: seen.current } }, { timeoutMs: LONGEST_MS })} hasArrived={() => set.state !== 'draft'}
          >
            <p className="text-label">{t('caseSets.ask.what', { count: set.counts.made })}</p>
          </ReasonDialog>
        )}
        {may.includes('agree') && (
          <ReasonDialog
            {...shared} look={mayGoOn ? 'main' : 'usual'} offBecause={offBecause} label={t('caseTests.agree')} title={t('caseSets.agree.title')} confirm={t('caseTests.agree.now')} confirmLook="main" reasonLabel={null}
            send={() => client('case_sets.agree', { params, body: { revision: seen.current } }, { timeoutMs: LONGEST_MS })} hasArrived={() => set.state !== 'asked'}
          >
            <p className="text-label">{t('caseSets.agree.what', { count: set.counts.made })}</p>
          </ReasonDialog>
        )}
        {may.includes('return') && (
          <ReasonDialog
            {...shared} label={t(isMine ? 'caseTests.back' : 'caseTests.return')} title={t(isMine ? 'caseTests.back.title' : 'caseTests.return.title')} confirm={t(isMine ? 'caseTests.back' : 'caseTests.return')} confirmLook="main" reasonLabel={isMine ? null : t('caseTests.return.why')}
            send={(why) => client('case_sets.return', { params, body: { revision: seen.current, why, ...(!isMine && test !== null && { test }) } })} hasArrived={() => set.state === 'draft'}
          >
            {isMine ? <p className="text-label">{t('caseSets.back.what')}</p> : test !== null && <p className="text-label">{t('caseSets.return.at')}</p>}
          </ReasonDialog>
        )}
      </div>
      {!mayGoOn && (mayAsk || may.includes('agree')) && <p id={`${id}-first`} className="text-label text-secondary">{t('caseSets.look.first', { count: look.need })}</p>}
    </div>
  )
}

function Delete({ area, set, known, leaving, onGone }: { area: string; set: CaseSet; known: Shown<SetPageOf>; leaving: { current: string | null }; onGone(name: string): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const seen = useRef(set.revision)
  return (
    <ReasonDialog
      label={t('caseSets.delete')} title={t('caseSets.delete.title', { name: visible(set.name) })} confirm={t('caseTests.delete.now')} confirmLook="danger" reasonLabel={null} at={known.at} refresh={() => void known.refresh()} said={() => null}
      onOpen={() => void (seen.current = set.revision)} failed={(failure) => <Failed failure={failure} />}
      send={() => {
        leaving.current = set.name
        return client('case_sets.delete', { params: { area, set: set.id }, query: { revision: seen.current } })
      }}
      onDone={() => onGone(set.name)}
    >
      <p className="text-label">{t(set.state === 'agreed' ? 'caseSets.delete.agreed' : 'caseSets.delete.what')}</p>
    </ReasonDialog>
  )
}

function Rename({ area, set, known, onDone }: { area: string; set: CaseSet; known: Shown<SetPageOf>; onDone(): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const [name, setName] = useState(set.name)
  /** The name that somebody has before them: a newer one is not overwritten in silence. */
  const [seen, setSeen] = useState(set.name)
  const act = useActWith<SetPageOf>(known, { ...ACT_WORDS, refused: (error) => (error.reason === 'changed_meanwhile' ? <Notice kind="bad">{t('caseSets.rename.behind', { name: visible(known.data?.set.name ?? '') })}</Notice> : <Refused error={error} />) })
  const isBehind = act.refused?.reason === 'changed_meanwhile'
  useEffect(() => {
    if (isBehind) setSeen(set.name)
  }, [isBehind, set.name])
  const wanted = name.trim()
  return (
    <form
      className={`${CARD} mb-6 max-w-xl`}
      onSubmit={(event) => {
        event.preventDefault()
        if (wanted === '') return
        if (wanted === set.name) return onDone()
        void act.run(() => client('case_sets.change', { params: { area, set: set.id }, body: { name: wanted, was: seen } }), { isDone: ({ set: now }) => now.name === wanted, said: t('caseSets.renamed'), onDone })
      }}
    >
      <label htmlFor={id} className="mb-1 block text-label font-medium">{t('caseSets.name')}</label>
      <input id={id} autoFocus value={name} maxLength={200} autoComplete="off" required aria-describedby={`${id}-hint`} onChange={(event) => setName(event.target.value)} className={FIELD} />
      <p id={`${id}-hint`} className="mt-1 text-label text-secondary">{t('caseSets.name.what')}</p>
      <div className="mt-3 flex flex-wrap gap-3">
        <Button type="submit" look="main" disabled={act.isBusy || wanted === ''}>{t('caseSets.rename.now')}</Button>
        <Button disabled={act.isBusy} onClick={onDone}>{t('reason.back')}</Button>
      </div>
      <div className="mt-3 empty:hidden">{act.trouble}</div>
    </form>
  )
}
