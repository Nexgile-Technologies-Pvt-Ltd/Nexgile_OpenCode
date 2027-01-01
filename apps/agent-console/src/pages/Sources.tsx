/** `areas/<area>/sources`: the entries of the business map whose source is not as it was. `sources/<package>/<kind>/<entry>`: one of them, what has changed, and the word of its owner (docs/agents/map-watch.md). */
import { useEffect, useId, useState } from 'react'
import { ApiError, type Answer } from '../api/client.ts'
import { areaPath } from '../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../state/console.tsx'
import { failureOf, Lost } from '../state/lost.ts'
import { Button } from '../ui/Button.tsx'
import { ErrorWords } from '../ui/ErrorNotice.tsx'
import { Link } from '../ui/Link.tsx'
import { NoAnswer } from '../ui/NoAnswer.tsx'
import { Notice } from '../ui/Notice.tsx'
import { ownerName, visible } from '../ui/outside.ts'
import { Page } from '../ui/Page.tsx'
import { momentIn } from '../ui/time.ts'
import { Said, useHeard } from '../ui/Voice.tsx'
import { WRONG } from '../ui/WrongChoice.tsx'
import type { ConsolePageProps } from './index.ts'

type Entry = Answer<'sources.get_changes'>
type Source = Entry['sources'][number]
const KINDS = ['object', 'link', 'number', 'example', 'rule', 'read', 'action'] as const
type Kind = (typeof KINDS)[number]
const isKind = (kind: string | undefined): kind is Kind => KINDS.some((one) => one === kind)
const keyOf = ({ source: { kind, name } }: Pick<Source, 'source'>): string => `${kind} ${name}`

export function Sources({ area, rest }: ConsolePageProps) {
  const [name, kind, entry] = rest
  return name !== undefined && isKind(kind) && entry !== undefined ? <OneEntry key={rest.join('/')} area={area.id} name={name} kind={kind} entry={entry} /> : <SourceList area={area.id} />
}

/** What a change means for the use of the entry, and until when. */
function useStateText() {
  const { t, language } = useTexts()
  return ({ source, state, until }: Pick<Source, 'source' | 'state' | 'until'>): string => {
    if (source.kind === 'dates' && state === 'asked') return t('sources.state.ends')
    return t(`sources.state.${state}`, { at: until === null ? '' : momentIn(language, Date.parse(until)) })
  }
}

function SourceList({ area }: { area: string }) {
  const { t, language } = useTexts()
  const stateText = useStateText()
  const known = useAnswer('sources.list_changes', { params: { area } })
  const { changes = [], unseen: all = [], more } = known.data ?? {}
  const unseen = all.filter(({ isNotSetUp }) => !isNotSetUp)
  const notSetUp = all.filter(({ isNotSetUp }) => isNotSetUp)
  return (
    <Page title={t('sources.title')} known={known}>
      {unseen.length > 0 && (
        <div className="mb-4 max-w-3xl">
          <Notice kind="bad" title={t('sources.unseen')}>
            <ul className="mt-1 list-disc ps-5">
              {unseen.map(({ kind, name, since, tries, why }) => (
                <li key={`${kind} ${name}`} className="break-words">
                  {t('sources.unseen.one', { source: t(`sources.source.${kind}`, { name: visible(name) }), at: momentIn(language, Date.parse(since)), count: tries })}
                  {why && <span lang="en" className="block">{visible(why)}</span>}
                </li>
              ))}
            </ul>
          </Notice>
        </div>
      )}
      {notSetUp.length > 0 && (
        <div className="mb-4 max-w-3xl">
          <Notice title={t('sources.notSetUp')} data-not-set-up="">
            <p>{t('sources.notSetUp.what')}</p>
            <ul className="mt-1 list-disc ps-5">
              {notSetUp.map(({ kind, name }) => (
                <li key={`${kind} ${name}`} className="break-words">
                  <span id={`not-set-up-${name}`}>{t(`sources.source.${kind}`, { name: visible(name) })}</span>: {t(kind === 'service' ? 'sources.notSetUp.service' : 'sources.notSetUp.document')}{' '}
                  {kind === 'service' && (
                    <Link to={areaPath(area, 'connections', 'all', name)} aria-describedby={`not-set-up-${name}`} className="font-medium underline underline-offset-2">
                      {t('sources.notSetUp.go')}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </Notice>
        </div>
      )}
      {known.data && changes.length === 0 && <Notice>{t(all.length === 0 ? 'sources.none' : 'sources.none.watched')}</Notice>}
      {changes.length > 0 && (
        <ul className="max-w-3xl divide-y divide-subtle rounded-lg border bg-paper">
          {changes.map(({ package: name, entry: { kind, id }, title, source, state, until, why, owner, foundAt }) => (
            <li key={`${name}/${kind}/${id} ${keyOf({ source })}`} className="px-4 py-3">
              <Link to={areaPath(area, 'sources', name, kind, id)} className="font-medium break-words underline-offset-2 hover:underline">
                {title}
              </Link>
              <p className="text-label break-words text-secondary">{t(`sources.entry.${kind}`, { id, package: name })}</p>
              <p className="my-1 break-words">{visible(why)}</p>
              <p className="text-label break-words">{stateText({ source, state, until })}</p>
              <p className="text-label break-words text-secondary">
                {t('sources.owner', { owner: ownerName(owner) })} · {t('sources.since', { at: momentIn(language, Date.parse(foundAt)) })}
              </p>
            </li>
          ))}
        </ul>
      )}
      {more && <p className="mt-2 text-label text-secondary">{t('access.more')}</p>}
      <NotRight area={area} />
    </Page>
  )
}

type Wrong = Answer<'sources.list_not_right'>['entries'][number]
const keyOfWrong = ({ package: name, entry: { kind, id }, owner }: Wrong): string => `${name}/${kind}/${id} ${owner}`

/** What people said about answers out of tables, for whoever answers for the meaning of their numbers (docs/agents/questions.md, "Was that right?"). */
function NotRight({ area }: { area: string }) {
  const { t } = useTexts()
  const id = useId()
  const known = useAnswer('sources.list_not_right', { params: { area } })
  const entries = known.data?.entries ?? []
  useHeard(() => (known.data && entries.length === 0 ? '' : null))
  const { voice } = useConsole()
  /** Those that were pressed, and nobody knows what became of it: the next list says it. */
  const [unsure] = useState(() => new Set<string>())
  useEffect(() => {
    if (!known.data) return
    const still = new Set(known.data.entries.map(keyOfWrong))
    for (const key of unsure) if (!still.has(key)) voice.say(t('sources.notRight.seen.said'))
    unsure.clear()
  }, [known.data, unsure, voice, t])
  if (known.error) return <div role="alert" className="mt-6 max-w-3xl"><ErrorWords error={known.error} /></div>
  if (entries.length === 0) return null
  return (
    <section aria-labelledby={id} data-not-right className="mt-8 max-w-3xl">
      <h2 id={id} className="mb-1 text-label-lg font-semibold">{t('sources.notRight')}</h2>
      <p className="mb-3 max-w-prose text-secondary">{t('sources.notRight.what')}</p>
      <ul className="divide-y divide-subtle rounded-lg border bg-paper">
        {entries.map((one) => <OneNotRight key={keyOfWrong(one)} area={area} one={one} at={known.at} refresh={known.refresh} onLost={() => void unsure.add(keyOfWrong(one))} />)}
      </ul>
      {known.data?.more && <p className="mt-2 text-label text-secondary">{t('access.more')}</p>}
    </section>
  )
}

function OneNotRight({ area, one, at, refresh, onLost }: { area: string; one: Wrong; at: number | null; refresh(): Promise<void>; onLost(): void }) {
  const { t, language } = useTexts()
  const { client, voice } = useConsole()
  const [state, setState] = useState<'idle' | 'sends' | ApiError | Lost>('idle')
  const { package: name, entry: { kind, id }, title, owner, times, lastAt, runs, mayEnd } = one
  const own = useId()
  const seen = async (): Promise<void> => {
    if (state === 'sends') return
    setState('sends')
    try {
      await client('sources.end_not_right', { params: { area, package: name, kind, entry: id }, body: { upTo: lastAt } })
    } catch (error) {
      const failure = failureOf(error)
      if (failure instanceof Lost) onLost()
      setState(failure)
      return refresh()
    }
    voice.say(t('sources.notRight.seen.said'))
    // the entry goes away then. Until that, the button stays pressed
    await refresh()
    setState('idle')
  }
  return (
    <li className="px-4 py-3" data-entry={`${kind}/${id}`}>
      <p id={`${own}-title`} className="font-medium break-words">{title}</p>
      <p id={`${own}-entry`} className="text-label break-words text-secondary">{t(`sources.entry.${kind}`, { id, package: name })}</p>
      <p className="my-1">{WRONG.filter((what) => times[what] > 0).map((what) => t('sources.notRight.times', { what: t(`wrong.${what}`), count: times[what] })).join(' · ')}</p>
      <p className="text-label break-words text-secondary">
        {t('sources.owner', { owner: ownerName(owner) })} · {t('sources.notRight.last', { at: momentIn(language, Date.parse(lastAt)) })}
      </p>
      {runs.length > 0 && (
        <p className="text-label">
          {t('sources.notRight.runs')}{' '}
          {runs.map((run, index) => (
            <Link key={run} to={areaPath(area, 'runs', run)} aria-describedby={`${own}-title ${own}-entry`} className="me-3 underline underline-offset-2">
              {t('sources.notRight.run', { number: index + 1 })}
            </Link>
          ))}
        </p>
      )}
      {mayEnd && (
        <Button className="mt-2" disabled={state === 'sends'} aria-describedby={`${own}-title ${own}-entry`} onClick={() => void seen()}>
          {t('sources.notRight.seen')}
        </Button>
      )}
      <div role="alert" className="mt-2 empty:hidden">
        {state instanceof Lost && <NoAnswer text="sources.notRight.unsure" at={at} lost={state} />}
        {state instanceof ApiError && <ErrorWords error={state} />}
      </div>
    </li>
  )
}

function OneEntry({ area, name, kind, entry }: { area: string; name: string; kind: Kind; entry: string }) {
  const { t } = useTexts()
  const params = { area, package: name, kind, entry }
  const known = useAnswer('sources.get_changes', { params })
  const { data } = known
  const isRight = known.error?.code === 'not_found'
  // the button and everything else go away with it
  useHeard(() => (isRight ? t('sources.nothingMore') : data ? '' : null))
  return (
    <Page title={data?.title ?? t(`sources.entry.${kind}`, { id: entry, package: name })} known={isRight ? undefined : known}>
      {isRight && <Notice kind="good">{t('sources.nothingMore')}</Notice>}
      {!isRight && data && (
        <>
          <p className="break-words text-secondary">{t(`sources.entry.${kind}`, { id: entry, package: name })}</p>
          <UsedBy {...data.usedBy} />
          {data.sources.map((one) => (
            <OneSource key={keyOf(one)} latest={one} owner={data.owner} params={params} at={known.at} refresh={known.refresh} />
          ))}
        </>
      )}
      <p className="mt-6">
        <Link to={areaPath(area, 'sources')} className="underline underline-offset-2">
          {t('sources.toList')}
        </Link>
      </p>
    </Page>
  )
}

function UsedBy({ workflows, agents }: Entry['usedBy']) {
  const { t } = useTexts()
  if (workflows.length + agents.length === 0) return <p className="mt-2">{t('sources.usedByNobody')}</p>
  return (
    <dl className="mt-2 max-w-prose">
      {([['sources.workflows', workflows], ['sources.agents', agents]] as const).map(([title, all]) =>
        all.length === 0 ? null : (
          <div key={title}>
            <dt className="inline text-secondary">{t(title)} </dt>
            <dd className="inline break-words">{all.map((one) => one.title).join(', ')}</dd>
          </div>
        ),
      )}
    </dl>
  )
}

/** What a person reads never changes by itself: they would confirm something that they have not read. */
function OneSource({ latest, ...rest }: { latest: Source } & Omit<ConfirmProps, 'source'>) {
  const { t } = useTexts()
  const stateText = useStateText()
  const [read, setRead] = useState(latest)
  const isNewer = latest.seen !== read.seen
  // the same changes in another state, such as when the time to answer is over
  useEffect(() => setRead((before) => (before.seen === latest.seen ? latest : before)), [latest])
  const { source, changes } = read
  // a name of a document can have a space in it, which would make two ids of one
  const id = useId()
  return (
    <section aria-labelledby={id} className="mt-6 max-w-3xl">
      <h2 id={id} className="text-label-lg font-semibold break-words">
        {t(`sources.source.${source.kind}`, { name: visible(source.name) })}
      </h2>
      <Said className="mb-2">{stateText(latest)}</Said>
      {isNewer && (
        <div role="alert" className="mb-3">
          <Notice kind="bad" title={t('sources.changedAgain')}>
            <Button className="mt-2" onClick={() => setRead(latest)}>
              {t('sources.showNew')}
            </Button>
          </Notice>
        </div>
      )}
      <ul className="divide-y divide-subtle rounded-lg border bg-paper">
        {changes.map(({ effect, place, text }) => (
          <li key={`${place} ${text}`} dir="auto" className="px-4 py-3 break-words">
            {visible(text)}
            {source.kind !== 'dates' && <p className="text-label text-secondary">{t(`sources.effect.${effect}`)}</p>}
          </li>
        ))}
      </ul>
      {source.kind === 'dates' ? <p className="mt-3 max-w-prose">{t('sources.needsVersion')}</p> : latest.state !== 'waiting' && !isNewer && <Confirm key={read.seen} source={read} {...rest} />}
    </section>
  )
}

interface ConfirmProps {
  source: Source
  owner: string
  params: { area: string; package: string; kind: Kind; entry: string }
  /** When `source` came. */
  at: number | null
  refresh(): Promise<void>
}

/** An entry that is confirmed waits, so this goes away with the click. */
function Confirm({ source: { source, seen, mayConfirm }, owner, params, at, refresh }: ConfirmProps) {
  const { t } = useTexts()
  const { client, answers } = useConsole()
  const [state, setState] = useState<'asked' | 'sends' | Lost | ApiError>('asked')
  if (!mayConfirm) return <p className="mt-3">{t('sources.onlyOwner', { owner: ownerName(owner) })}</p>
  const confirm = async (): Promise<void> => {
    setState('sends')
    try {
      await client('sources.confirm', { params, body: { source, seen } })
      setState('asked')
    } catch (error) {
      setState(failureOf(error))
    }
    // the answer says what holds: the entry is right now, or something else has changed
    await Promise.all([refresh(), answers.ask('sources.list_changes', { params: { area: params.area } })])
  }
  return (
    <div className="mt-3 max-w-prose">
      <p className="mb-3">{t('sources.confirm.more')}</p>
      <Button look="main" disabled={state === 'sends'} onClick={() => void confirm()}>
        {t('sources.confirm')}
      </Button>
      <div role="alert" className="mt-3 empty:hidden">
        {state instanceof Lost && <NoAnswer text="sources.unsure" at={at} lost={state} />}
        {state instanceof ApiError && <ErrorWords error={state} />}
      </div>
    </div>
  )
}
