/**
 * "Somebody said: this is wrong" on the page Quality (DRF-5, docs/cloud/company-map-wrong-answers.md). Whoever looks after the map sees what people said of answers, what the agent found, and decides;
 * anybody else sees what they said themselves and what became of it.
 */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { LoaderCircle } from 'lucide-react'
import type { COMPANY_MAP_ROUTES, MAP_QUALITY_ROUTES, MAP_WRONG_ROUTES, MapWrong, MapWrongChange, MapWrongSaid, PlatformClient } from '@nexgile/platform-client'
import { NotRead } from '../../cloud/data/parts'
import { CARD, LINK } from '../../cloud/looks'
import { useAnswer } from '../../cloud/use-answer'
import { useRows } from '../../cloud/use-rows'
import { useStep } from '../../cloud/use-step'
import { formatDateTime, formatNumber } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { wayFromHere } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { changeLines, type ChangeLine, withSide } from '../../studio/ontology/entry-changes'
import { entryName, kindWord } from '../../studio/ontology/entry-words'
import { useMapText } from '../../studio/ontology/map-text'
import { Changes } from '../../studio/ontology/parts'
import { entryPath, proposalPath } from '../paths'
import { QuestionDialog } from '../quality/QuestionDialog'
import type { WhyClient } from '../quality/QuestionWhy'
import { rightWords, stateWords, wrongProblem } from './words'

export type WrongClient = Pick<PlatformClient<typeof MAP_WRONG_ROUTES & typeof MAP_QUALITY_ROUTES & typeof COMPANY_MAP_ROUTES>, 'call'> & WhyClient
type Org = Pick<CurrentOrg, 'orgId' | 'slug'>

const LOOKING_MS = 3_000
const QUIET_MS = 60_000
/** So many stand there at once: each of them wants to be read. */
const SHOWN = 3
type Only = 'open' | 'ended'

interface Props {
  client: WrongClient
  org: Org
  /** Whoever writes or approves in the map hears what others said. */
  isKeeper: boolean
  mayWrite: boolean
  /** Out of the address: the one that a message is about. */
  wanted: string | null
  /** A known question was added. */
  onAdded(): void
}
export function SomebodySaid(props: Props) {
  return props.isKeeper ? <ForKeepers {...props} /> : <OnlyYours {...props} />
}

function Frame({ title, children, name }: { title: string; children: ReactNode; name: string }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className={`${CARD} flex min-w-0 flex-col gap-3 p-4 sm:px-5`} data-somebody-said={name}>
      <h2 id={id} className="text-title font-semibold">{title}</h2>
      {children}
    </section>
  )
}

/** A little wider than what stands in it, so that the line of the focus does not touch the words. */
const ITEM = '-mx-2 flex min-w-0 flex-col rounded-md px-2 py-3 outline-none focus-visible:ring-2 focus-visible:ring-accent'

/** The one that somebody came for stands first and has the focus, once. */
function useArrival<T extends HTMLElement>(isWanted: boolean) {
  const ref = useRef<T>(null)
  useEffect(() => {
    if (!isWanted) return
    ref.current?.scrollIntoView({ block: 'nearest' })
    ref.current?.focus({ preventScroll: true })
  }, [isWanted])
  return ref
}

function ForKeepers({ client, org, mayWrite, wanted, onAdded }: Props) {
  const { t } = useTranslation()
  const { orgId } = org
  const params = { orgId }
  const [only, setOnly] = useState<Only>('open')
  const [shown, setShown] = useState(SHOWN)
  const rows = useRows<MapWrong>(`${orgId} ${only}`, (page, signal) => client.call('companyMap.wrong.list', { params, query: { ...page, only } }, { signal }), ({ id }) => id)
  const one = useAnswer<MapWrong>(wanted === null ? null : `${orgId} ${wanted}`, (signal) => client.call('companyMap.wrong.get', { params: { orgId, wrongId: wanted! } }, { signal }))
  /** What was decided here stays where it is until somebody leaves, with what became of it. */
  const [decided, setDecided] = useState<Readonly<Record<string, MapWrong>>>({})
  const items = rows.isOther ? null : rows.items
  const first = one.value && !one.isOther ? one.value : null
  const all = items === null && !first ? null : [...(first ? [first] : []), ...(items ?? []).filter(({ id }) => id !== first?.id)]
  const kept = Object.values(decided).filter(({ id }) => !all?.some((row) => row.id === id))
  const isMoving = all?.some(({ state }) => state === 'looking') === true
  const again = () => { if (!rows.reading) rows.again(); if (wanted !== null && !one.reading) one.again() }
  usePeriodicRefresh(again, isMoving ? LOOKING_MS : QUIET_MS)
  const list = all && [...kept, ...all]
  const isNone = list?.length === 0 && rows.items !== null
  return (
    <Frame
      name="keeper" title={t('companyMap.wrong.card.title')}
    >
      {wanted !== null && one.error !== null && <p role="status" className="text-label-sm text-secondary" data-wrong-gone="">{t('companyMap.wrong.refused.gone')}</p>}
      {rows.error !== null && <NotRead error={rows.error} reading={rows.reading} onRetry={rows.again} />}
      {list === null && rows.error === null && <p role="status" className="text-label-sm text-secondary">{t('companyMap.loading')}</p>}
      {isNone && <p className="text-label text-secondary" data-nobody-said="">{t(only === 'open' ? 'companyMap.wrong.card.none' : 'companyMap.wrong.card.noneEnded')}</p>}
      {list && list.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col divide-y divide-border">
          {list.slice(0, shown).map((wrong) => (
            <One
              key={wrong.id} client={client} org={org} wrong={decided[wrong.id] && decided[wrong.id]!.state !== 'looking' ? decided[wrong.id]! : wrong} isWanted={wrong.id === wanted} mayWrite={mayWrite} onAdded={onAdded}
              onDecided={(now) => { setDecided((last) => ({ ...last, [now.id]: now })); again() }}
            />
          ))}
        </ul>
      )}
      {list && (list.length > shown || rows.isMore) && (
        <SecondaryButton className="self-start max-sm:min-h-11" disabled={rows.reading && list.length <= shown} onClick={() => { setShown(shown + 10); if (list.length < shown + 10 && rows.isMore) rows.more() }} data-more-wrong="">{t('companyMap.quality.questions.more')}</SecondaryButton>
      )}
      <button type="button" className={`${LINK} self-start text-label-sm max-sm:inline-flex max-sm:min-h-11 max-sm:items-center`} onClick={() => { setOnly(only === 'open' ? 'ended' : 'open'); setShown(SHOWN); setDecided({}) }} data-wrong-only={only}>{t(`companyMap.wrong.card.show.${only === 'open' ? 'ended' : 'open'}`)}</button>
    </Frame>
  )
}

function One({ client, org: { orgId, slug }, wrong, isWanted, mayWrite, onDecided, onAdded }: { client: WrongClient; org: Org; wrong: MapWrong; isWanted: boolean; mayWrite: boolean; onDecided(wrong: MapWrong): void; onAdded(): void }) {
  const { t } = useTranslation()
  const box = useArrival<HTMLLIElement>(isWanted)
  const told = useRef<HTMLDivElement>(null)
  const { busy, error, run } = useStep()
  const [isAdding, setAdding] = useState(false)
  const [isAdded, setAdded] = useState(false)
  const { id, state, change, may, voices, people, differs, question, triesAgainAt } = wrong
  const params = { orgId, wrongId: id }
  const right = differs ? null : voices.find((one) => one.right !== null)?.right ?? null
  const first = change?.entries[0] ?? null
  const act = (what: 'refuse' | 'again') => run(async () => {
    onDecided(await client.call(`companyMap.wrong.${what}`, { params, body: {} }))
    // the button that had it is gone
    requestAnimationFrame(() => told.current?.focus())
  })
  const look = () => run(async () => {
    const goOn = wayFromHere()
    const now = await client.call('companyMap.wrong.propose', { params, body: {} })
    if (now.state === 'in_map' && first) goOn(proposalPath(slug, first))
    else onDecided(now)
  })
  return (
    <li ref={box} tabIndex={-1} className={`${ITEM} gap-2.5`} data-wrong={id} data-wrong-state={state}>
      <ul role="list" className="flex min-w-0 flex-col gap-1.5">{voices.slice(0, 5).map((voice) => <Voice key={voice.id} voice={voice} />)}</ul>
      {people > 5 && <p className="text-label-sm text-secondary" data-wrong-people={people}>{t('companyMap.wrong.card.people', { count: people, number: formatNumber(people) })}</p>}
      {differs && <p className="text-label-sm font-medium" data-wrong-differs="">{t('companyMap.wrong.card.differs')}</p>}
      <p className="text-label-sm text-secondary wrap-anywhere" data-wrong-of="">{t('companyMap.wrong.card.question')} <bdi>{question}</bdi></p>
      <div ref={told} tabIndex={-1} role="status" className="rounded-sm text-label wrap-anywhere outline-none empty:hidden focus-visible:ring-2 focus-visible:ring-accent" data-wrong-told="">
        {state === 'looking' ? <><LoaderCircle aria-hidden="true" className="me-1.5 inline size-4 align-text-bottom text-accent motion-safe:animate-spin" />{triesAgainAt === null ? t('companyMap.wrong.card.looking') : t('companyMap.wrong.card.triesAgain', { time: formatDateTime(triesAgainAt) })}</>
          : state === 'found' ? null : t(`companyMap.wrong.card.state.${state}`)}
        {wrong.reason !== null && (state === 'right' || state === 'unsure') && ` ${t(`companyMap.wrong.reason.${wrong.reason}`)}`}
      </div>
      {wrong.sentence !== null && change === null && <p dir="auto" className="text-label wrap-anywhere" data-wrong-sentence="">{wrong.sentence}</p>}
      {change && <Proposed client={client} orgId={orgId} change={change} sentence={wrong.sentence} />}
      {error !== null && <div data-refused=""><RequestError problem={wrongProblem(error)} /></div>}
      <div className="flex min-w-0 flex-wrap items-center gap-2 empty:hidden">
        {may.propose && <PrimaryButton className="max-sm:min-h-11" disabled={busy} onClick={look} data-wrong-look="">{t('companyMap.wrong.card.look')}</PrimaryButton>}
        {(state === 'in_map' || state === 'better') && first && <ShellLink href={state === 'in_map' ? proposalPath(slug, first) : entryPath(slug, first)} className={`${LINK} text-label max-sm:inline-flex max-sm:min-h-11 max-sm:items-center`} data-wrong-entry="">{t('companyMap.wrong.card.look')}</ShellLink>}
        {may.refuse && <SecondaryButton className="max-sm:min-h-11" disabled={busy} onClick={() => act('refuse')} data-wrong-no="">{t('companyMap.wrong.card.no')}</SecondaryButton>}
        {may.again && <SecondaryButton className="max-sm:min-h-11" disabled={busy} onClick={() => act('again')} data-wrong-again="">{t('companyMap.wrong.card.again')}</SecondaryButton>}
        {mayWrite && state !== 'looking' && (wrong.isKnown || isAdded
          ? <p role="status" className="text-label-sm text-secondary" data-wrong-known="">{t('companyMap.wrong.card.added')}</p>
          : <SecondaryButton className="max-sm:min-h-11" aria-haspopup="dialog" disabled={busy} onClick={() => setAdding(true)} data-wrong-add="">{t('companyMap.wrong.card.add')}</SecondaryButton>)}
      </div>
      {isAdding && (
        <QuestionDialog
          client={client} orgId={orgId} before={null} start={{ id, question, known: right === null ? null : right.row === null ? { kind: 'number', is: right.is, also: [] } : { kind: 'rows', rows: [{ label: right.row, is: right.is }], ranked: false }, sources: wrong.sources }}
          onClose={() => setAdding(false)} onOld={() => {}} onSaved={() => { setAdding(false); setAdded(true); onAdded() }}
        />
      )}
    </li>
  )
}

function Voice({ voice: { person, said, right, at } }: { voice: MapWrong['voices'][number] }) {
  const { t } = useTranslation()
  const values = { name: person?.name ?? t('companyMap.quality.somebody'), time: formatDateTime(at), said: said ?? '', right: right ? rightWords(right, t) : '' }
  const key = said === null ? 'onlyRight' : right === null ? 'only' : 'both'
  return <li className="text-label wrap-anywhere" data-wrong-voice=""><Trans i18nKey={`companyMap.wrong.voice.${key}`} values={values} shouldUnescape components={{ name: <strong dir="auto" className="font-semibold" />, said: <bdi /> }} /></li>
}

function Proposed({ client, orgId, change, sentence }: { client: WrongClient; orgId: string; change: MapWrongChange; sentence: string | null }) {
  const t = useMapText()
  const { entries, known, fits, isOfWords } = change
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-sunken px-3 py-2.5 text-label-sm" data-wrong-proposed={entries.length}>
      <h3 className="text-label-sm font-semibold">{t('companyMap.wrong.card.proposes')}</h3>
      {sentence !== null && <p dir="auto" className="wrap-anywhere" data-wrong-sentence="">{sentence}</p>}
      {entries.map((entry) => <OfEntry key={`${entry.kind}/${entry.id}`} client={client} orgId={orgId} entry={entry} />)}
      <p data-wrong-known-tried={known ? `${known.before} ${known.after} ${known.of}` : 'none'}>
        {known ? t('companyMap.wrong.card.known', { after: formatNumber(known.after), all: formatNumber(known.of), before: formatNumber(known.before) }) : t('companyMap.wrong.card.notMeasured')}
        {known && known.worse > 0 && ` ${t('companyMap.wrong.card.worse', { count: known.worse, number: formatNumber(known.worse) })}`}
      </p>
      {fits !== null && <p data-wrong-fits={fits}>{t(fits ? 'companyMap.wrong.card.fits' : 'companyMap.wrong.card.fitsNot')}</p>}
      {isOfWords && <p className="text-secondary">{t('companyMap.wrong.card.words')}</p>}
    </div>
  )
}

/** What would be different, in words and as it is written. The words need all of the entry, which is read for them; what is written stands there without it. */
function OfEntry({ client, orgId, entry: { kind, id, title, changes } }: { client: WrongClient; orgId: string; entry: MapWrongChange['entries'][number] }) {
  const t = useMapText()
  const { value } = useAnswer(`${orgId} ${kind}/${id} ${JSON.stringify(changes)}`, (signal) => client.call('companyMap.get', { params: { orgId, kind, entryId: id } }, { signal }))
  const said = useMemo(() => {
    if (!value) return []
    const lines = changeLines(t, kind, withSide(value.content, changes, 'before'), withSide(value.content, changes, 'after'))
    // before and after stand below as they are written
    return lines.flatMap((line) => (line.form === 'sentence' ? [{ ...line, inside: [], sentence: { pieces: line.sentence.pieces, below: null } }] : []))
  }, [t, value, kind, changes])
  const written = useMemo(() => linesOf(t, { kind, changes }), [t, kind, changes])
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-wrong-entry-changes={`${kind}/${id}`}>
      <p dir="auto" className="font-medium wrap-anywhere">{t('companyMap.versions.entry', { kind: kindWord(t, kind), name: entryName({ id, title }) })}</p>
      {said.length > 0 && <Changes lines={said} />}
      <div className="min-w-0 rounded-md border border-border bg-background px-3 py-2"><Changes lines={written} /></div>
    </div>
  )
}
/** Both sides out of what changes alone. */
function linesOf(t: ReturnType<typeof useMapText>, { kind, changes }: Pick<MapWrongChange['entries'][number], 'kind' | 'changes'>): ChangeLine[] {
  const side = (which: 'before' | 'after') => {
    const content: Record<string, unknown> = {}
    for (const { path, [which]: value } of changes) {
      let group = content
      for (const name of path.slice(0, -1)) group = (group[name] ??= {}) as Record<string, unknown>
      const last = path.at(-1)
      if (last !== undefined && value !== undefined) group[last] = value
    }
    return content
  }
  return changeLines(t, kind, side('before'), side('after'))
}

function OnlyYours({ client, org, wanted }: Props) {
  const { t } = useTranslation()
  const { orgId, slug } = org
  const rows = useRows<MapWrongSaid>(orgId, (page, signal) => client.call('companyMap.wrong.said', { params: { orgId }, query: page }, { signal }), ({ id }) => id)
  const { items } = rows
  usePeriodicRefresh(() => { if (!rows.reading) rows.again() }, items?.some(({ state }) => state === 'looking') ? LOOKING_MS : QUIET_MS)
  // whoever never said it has no need of an empty card
  if (items === null || items.length === 0) return wanted === null || items === null ? null : <Frame name="yours" title={t('companyMap.wrong.card.titleYours')}><p role="status" className="text-label-sm text-secondary" data-wrong-gone="">{t('companyMap.wrong.refused.gone')}</p></Frame>
  return (
    <Frame name="yours" title={t('companyMap.wrong.card.titleYours')}>
      <ul role="list" className="flex max-h-[40rem] min-w-0 flex-col divide-y divide-border overflow-y-auto">{items.map((said) => <Yours key={said.id} said={said} slug={slug} isWanted={said.wrongId === wanted} />)}</ul>
      {rows.isMore && <SecondaryButton className="self-start max-sm:min-h-11" disabled={rows.reading} onClick={rows.more} data-more-wrong="">{t('companyMap.quality.questions.more')}</SecondaryButton>}
    </Frame>
  )
}
function Yours({ said, slug, isWanted }: { said: MapWrongSaid; slug: string; isWanted: boolean }) {
  const { t } = useTranslation()
  const box = useArrival<HTMLLIElement>(isWanted)
  return (
    <li ref={box} tabIndex={-1} className={`${ITEM} gap-1 text-label`} data-wrong={said.wrongId} data-wrong-state={said.state}>
      <p dir="auto" className="font-medium wrap-anywhere">{said.question}</p>
      <p className="text-label-sm text-secondary wrap-anywhere">{formatDateTime(said.at)}: {said.said !== null && <bdi>{said.said}</bdi>} {said.right && rightWords(said.right, t)}</p>
      <p className="wrap-anywhere" data-wrong-told="">{stateWords(said, t).join(' ')}{said.sentence !== null && said.state !== 'refused' && <> <bdi>{said.sentence}</bdi></>}</p>
      {said.entry && <ShellLink href={entryPath(slug, said.entry)} className={`${LINK} self-start max-sm:inline-flex max-sm:min-h-11 max-sm:items-center`} data-wrong-entry="">{t('companyMap.versions.entry', { kind: kindWord(t, said.entry.kind), name: entryName(said.entry) })}</ShellLink>}
    </li>
  )
}
