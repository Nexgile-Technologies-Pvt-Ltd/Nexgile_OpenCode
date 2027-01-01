/**
 * Choosing where files are copied from in SharePoint (SRC-3.2, #899): the sites of a connection, their libraries and
 * folders, each a button that opens it; in Google Drive (SRC-12, #915) the shared drives of the account and their folders;
 * in Notion the pages and databases that are shared with the connection, and the pages in them.
 * A library, a drive or a folder is chosen as a whole; what is left out of it comes after (`FiltersFields`). A list of a site, or its pages, is chosen too (SRC-14, #917): there is nothing in it to open, so its
 * name is text, with how many rows or pages there are.
 *
 * Of a relay (SRC-10) the sources are here that its own file names, each chosen as a whole; one that the relay cannot read says why.
 *
 * A site the app may not read is in the list and cannot be opened: it says which right is missing, what the customer's
 * administrator does about it, with the guide, and **Check again**. A site that is not in the list is looked up by its
 * address; one that can be read joins the list. A shared drive has no address to look up: Google lists every drive that
 * the account is a member of, and a closed one says what its manager does. Notion has no list of what is shared, only a
 * search by title: what was worked out from it may lack some, so there is a field that searches, and a sentence that says so.
 *
 * Everything is a button or a field in the order it is read, so the keyboard needs no keys of its own. The focus moves to
 * the heading of what was opened, and back to its button on the way up; how many places are there is read out.
 */
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { SPECS_LIST } from '../components/specs-styles'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight, CircleAlert, ExternalLink } from 'lucide-react'
import { KNOWLEDGE_CONNECTION_LIMITS, KNOWLEDGE_PLACE_LIMITS, type KnowledgeConnection, type KnowledgeConnectionKind, type KnowledgePlace, type PlatformClient } from '@nexgile/platform-client'
import { CONNECTION_GUIDES, guidePath } from '../../guides/guides'
import { formatNumber } from '../../format'
import { SecondaryButton, TextField } from '../../pages/page-parts'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { emptied } from '../hooks/emptied'
import { problemKey, RELAY_SYSTEM_KEYS } from '../../settings/pages/connection-model'
import { browserWords, canOpen, chooseHereKey, chooseProblem, LOOK_AFTER_MS, nothingInKey, placeWords, type ChooseProblem, type Trail } from './choose-model'
import { usePlaces, type PlacesAnswer } from './use-places'

/** Parts of a list that are read one after the other until one has a folder in it. */
export const EMPTY_PARTS_MAX = 10

export interface SiteBrowserProps {
  /** Of the heading, which the form's list of problems leads to. */
  id: string
  orgId: string
  connection: KnowledgeConnection
  client: Pick<PlatformClient, 'call'>
  /** What is open at first; empty: the list of sites. */
  start: Trail
  error: string | null
  /** The site, and what was opened of it, the chosen place last. */
  onChoose(trail: Trail): void
}

const LINK = 'inline-flex min-h-6 items-center gap-1.5 rounded font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

const canChoose = (place: KnowledgePlace): boolean => place.kind !== 'site' && place.reason === null
const isSame = (a: KnowledgePlace, b: KnowledgePlace): boolean => a.id === b.id || (a.url !== null && a.url === b.url)
/** The sites with the ones that were looked up: in the place of the one that was there, or in front. */
function withFound(sites: readonly KnowledgePlace[], found: readonly KnowledgePlace[]): KnowledgePlace[] {
  return [...found.filter((f) => !sites.some((s) => isSame(s, f))), ...sites.map((s) => found.find((f) => isSame(f, s)) ?? s)]
}

export function SiteBrowser({ id, orgId, connection, client, start, error, onChoose }: SiteBrowserProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const number = (n: number) => formatNumber(n, { locale })
  const whatOf = (place: KnowledgePlace) => {
    const system = connection.places.find((p) => p.ref === place.id)?.system
    if (place.kind === 'source' && system) return t(RELAY_SYSTEM_KEYS[system])
    const words = placeWords(place, number)
    return t(words.key, words.values)
  }
  const top = browserWords(connection.kind)
  const [trail, setTrail] = useState<Trail>(start)
  const here = trail[trail.length - 1] ?? null
  const inHere = here?.id
  const [typed, setTyped] = useState('')
  const search = here === null ? top.search : undefined
  const wanted = search ? typed.trim() : ''
  const read = usePlaces({ client, orgId, connectionId: connection.id, question: { kind: 'place', ...(inHere === undefined ? {} : { in: inHere }), ...(wanted ? { q: wanted } : {}) }, until: 1, parts: EMPTY_PARTS_MAX, delayMs: wanted ? LOOK_AFTER_MS : 0 })
  /** Sites that were looked up by their address, and closed ones that can be read by now. */
  const [found, setFound] = useState<readonly KnowledgePlace[]>([])
  const state = read?.state ?? 'reading'
  const isListed = state !== 'reading' || (read?.places.length ?? 0) > 0
  // What was looked up joins the list; on its own, before the list is read, it would pass for all of it
  const places = useMemo(() => (here === null && isListed ? withFound(read?.places ?? [], found) : (read?.places ?? [])), [read?.places, found, here, isListed])
  const heading = useRef<HTMLHeadingElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const moved = useRef(false)
  /** The place whose button takes the focus once it is there: after going up, and when a closed site can be opened. */
  const back = useRef<string | null>(null)
  const [opened, setOpened] = useState('')

  function go(next: Trail) {
    back.current = next.length < trail.length ? trail[next.length]!.id : null
    moved.current = true
    setOpened('')
    setTrail(next)
  }

  const put = (place: KnowledgePlace) => setFound((before) => [place, ...before.filter((p) => !isSame(p, place))])

  function onChecked(place: KnowledgePlace) {
    back.current = place.id
    setOpened(t('specs.knowledge.places.closed.open', { name: place.name }))
    put(place)
  }

  useEffect(() => {
    if (!moved.current) return
    moved.current = false
    heading.current?.focus()
  }, [trail])
  useEffect(() => {
    if (!isListed || !back.current) return
    const wanted = back.current
    back.current = null
    // Only while the person is still where the change left them
    if (document.activeElement === heading.current || isFocusLost() || !document.activeElement?.isConnected) list.current?.querySelector<HTMLElement>(`[data-place-open="${CSS.escape(wanted)}"]`)?.focus()
  }, [isListed, places])

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {trail.length > 0 && (
        <nav aria-label={t('specs.knowledge.places.path')} className="min-w-0 text-label-sm" data-place-path="">
          <ol className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1">
            {[null, ...trail].map((place, i) => (
              <li key={place?.id ?? 'top'} className="flex min-w-0 items-center gap-1">
                {i > 0 && <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-foreground/65" />}
                {i < trail.length ? (
                  <button type="button" className={`${LINK} min-w-0 text-left wrap-anywhere`} onClick={() => go(trail.slice(0, i))} data-place-up={i}>
                    {place?.name ?? t(top.top)}
                  </button>
                ) : (
                  <span aria-current="true" className="min-w-0 font-medium wrap-anywhere">
                    {place?.name}
                  </span>
                )}
              </li>
            ))}
          </ol>
        </nav>
      )}
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h3 id={id} ref={heading} tabIndex={-1} className="min-w-0 rounded text-label font-semibold outline-none wrap-anywhere focus-visible:ring-2 focus-visible:ring-accent" data-place-here="">
          {here ? here.name : t(top.top)}
        </h3>
        {here && canChoose(here) && (
          <SecondaryButton className="min-h-9 !px-3 !text-label-sm" aria-label={`${t(chooseHereKey(here.kind))}: ${here.name}`} onClick={() => onChoose(trail)} data-place-choose-here="">
            {t(chooseHereKey(here.kind))}
          </SecondaryButton>
        )}
      </div>
      {error && (
        <p id={`${id}-error`} className="text-label-sm text-destructive">
          {error}
        </p>
      )}
      {search && (
        <TextField
          id={`${id}-search`}
          type="search"
          label={t(search.label)}
          hint={t(search.hint)}
          value={typed}
          maxLength={KNOWLEDGE_PLACE_LIMITS.queryChars}
          autoComplete="off"
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={(event) => {
            // the list follows what is typed; Enter does not send the dialog's form
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.preventDefault()
          }}
          data-place-search=""
        />
      )}
      <p role="status" className="sr-only" data-place-said="">
        {isListed && state !== 'failed' ? t('specs.knowledge.places.found', { count: places.length, number: number(places.length), where: here?.name ?? connection.name }) : ''} {opened}
      </p>
      {!isListed && <SkeletonRows rows={4} label={t('specs.knowledge.places.loading')} />}
      {(state === 'done' || state === 'more') && places.length === 0 && (
        <p className="text-label-sm" data-place-none="">
          {t(state === 'more' ? 'specs.knowledge.places.noneYet' : here ? nothingInKey(here.kind) : search && wanted ? search.none : top.none, { account: connection.account ?? connection.name })}
        </p>
      )}
      {places.length > 0 && (
        <ul ref={list} aria-labelledby={id} className={SPECS_LIST} data-place-list="">
          {places.map((place) =>
            place.reason !== null && place.kind === 'source' ? (
              <ClosedSource key={place.id} connection={connection} place={place} />
            ) : place.reason !== null && place.kind !== 'site' ? (
              <ClosedInDrive key={place.id} connection={connection} place={place} />
            ) : place.reason !== null ? (
              <ClosedPlace key={place.id} orgId={orgId} connection={connection} place={place} client={client} onChecked={onChecked} />
            ) : (
              <li key={place.id} className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-2 text-label-sm" data-place={place.kind}>
                {canOpen(place) ? (
                  <button type="button" className={`${LINK} min-w-0 flex-1 basis-40 text-left`} onClick={() => go([...trail, place])} data-place-open={place.id}>
                    <span className="min-w-0 wrap-anywhere">{place.name}</span>
                    <ChevronRight aria-hidden="true" className="size-4 shrink-0" />
                  </button>
                ) : (
                  <span className="min-w-0 flex-1 basis-40 font-medium wrap-anywhere">{place.name}</span>
                )}
                <span className="flex shrink-0 items-center gap-3">
                  {/* Titles repeat in a workspace: a look at the page tells which one it is */}
                  {top.search && place.url && (
                    <a href={place.url} target="_blank" rel="noopener noreferrer" className={LINK} aria-label={t('specs.knowledge.places.notion.look', { name: place.name })} data-place-look="">
                      <ExternalLink aria-hidden="true" className="size-4 shrink-0" />
                    </a>
                  )}
                  <span className="text-foreground/70 tabular-nums">{whatOf(place)}</span>
                  {canChoose(place) && (
                    <SecondaryButton className="min-h-8 !px-3 !text-label-sm" aria-label={t('specs.knowledge.places.chooseOf', { name: place.name })} onClick={() => onChoose([...trail, place])} data-place-choose={place.id}>
                      {t('specs.knowledge.places.choose')}
                    </SecondaryButton>
                  )}
                </span>
              </li>
            ),
          )}
        </ul>
      )}
      <MorePlaces places={read} />
      {search && !wanted && state === 'done' && read?.unlisted && (
        <p className="text-label-sm" data-place-unlisted="">
          {t(search.unlisted)}
        </p>
      )}
      {here === null && isListed && connection.kind === 'sharepoint' && <OtherSite orgId={orgId} connection={connection} client={client} onFound={put} />}
    </div>
  )
}

/** A list that goes on, or that could not be read. */
export function MorePlaces({ places }: { places: PlacesAnswer | null }) {
  const { t } = useTranslation()
  if (!places || places.state === 'done' || (places.state === 'reading' && places.places.length === 0)) return null
  if (places.state === 'failed') return <SpecsProblemNotice problem={places.problem} onRetry={places.goOn} />
  const reading = places.state === 'reading'
  return (
    <div>
      <SecondaryButton
        className="min-h-9 !px-3 !text-label-sm aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
        aria-disabled={reading || undefined}
        onClick={() => {
          if (!reading) places.goOn()
        }}
        data-place-more=""
      >
        {t(reading ? 'specs.knowledge.places.loading' : 'specs.knowledge.places.more')}
      </SecondaryButton>
    </div>
  )
}

function GuideLink({ kind }: { kind: KnowledgeConnectionKind }) {
  const { t } = useTranslation()
  return (
    <a href={guidePath(CONNECTION_GUIDES[kind])} target="_blank" rel="noopener" className={`${LINK} text-accent`} data-place-guide="">
      {t('specs.knowledge.places.closed.guide')}
      <ExternalLink aria-hidden="true" className="size-4 shrink-0" />
    </a>
  )
}

/** What the customer's administrator does so that the app may read a site, by what is missing. */
export function AccessHelp({ kind, missing }: { kind: KnowledgeConnectionKind; missing: readonly string[] }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col items-start gap-1" data-place-help={missing.length > 0 ? 'rights' : 'role'}>
      <p>{missing.length > 0 ? t('specs.knowledge.places.closed.rights', { rights: missing.join(', ') }) : t('specs.knowledge.places.closed.role')}</p>
      <GuideLink kind={kind} />
    </div>
  )
}

function ClosedName({ words }: { words: string }) {
  return (
    <p className="flex min-w-0 items-start gap-1.5 font-medium text-destructive">
      <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 wrap-anywhere">{words}</span>
    </p>
  )
}

/** A shared drive, or a folder of one, whose files the account may not have: a manager of the drive changes that. */
function ClosedInDrive({ connection, place }: { connection: KnowledgeConnection; place: KnowledgePlace }) {
  const { t } = useTranslation()
  return (
    <li className="flex min-w-0 flex-col items-start gap-2 px-3 py-2 text-label-sm" data-place={place.kind} data-place-closed="">
      <ClosedName words={t('specs.knowledge.places.drives.closed', { name: place.name })} />
      <p>{t(place.kind === 'drive' ? 'specs.knowledge.places.drives.closedDrive' : 'specs.knowledge.places.drives.closedFolder', { account: connection.account ?? connection.name })}</p>
      <GuideLink kind={connection.kind} />
    </li>
  )
}

/** A source that the relay itself cannot read, with why, as it said last. */
function ClosedSource({ connection, place }: { connection: KnowledgeConnection; place: KnowledgePlace }) {
  const { t } = useTranslation()
  const problem = connection.places.find((p) => p.ref === place.id)?.problem
  return (
    <li className="flex min-w-0 flex-col items-start gap-2 px-3 py-2 text-label-sm" data-place={place.kind} data-place-closed="">
      <ClosedName words={t('specs.knowledge.places.relay.closed', { name: place.name })} />
      <p>{t(problemKey(problem ?? 'places_closed', connection.kind))}</p>
      <GuideLink kind={connection.kind} />
    </li>
  )
}

interface CheckProps {
  orgId: string
  connection: KnowledgeConnection
  client: Pick<PlatformClient, 'call'>
}

/** A site the app may not read: it cannot be opened, and says what has to be done. */
function ClosedPlace({ orgId, connection, place, client, onChecked }: CheckProps & { place: KnowledgePlace; onChecked(place: KnowledgePlace): void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [missing, setMissing] = useState<readonly string[]>(connection.missingRights)
  const [problem, setProblem] = useState<ChooseProblem | null>(null)
  const [said, setSaid] = useState('')

  async function check() {
    if (busy || !place.url) return
    setBusy(true)
    setProblem(null)
    setSaid('')
    try {
      const found = await client.call('specs.knowledgeConnections.findPlace', { params: { orgId, connectionId: connection.id }, body: { address: place.url } })
      if (found.place.reason === null) return onChecked(found.place)
      setMissing(found.missingRights)
      setSaid(t('specs.knowledge.places.closed.still', { name: place.name }))
    } catch (error) {
      setProblem(chooseProblem(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className="flex min-w-0 flex-col gap-2 px-3 py-2 text-label-sm" data-place={place.kind} data-place-closed="">
      <ClosedName words={t('specs.knowledge.places.closed.title', { name: place.name })} />
      <AccessHelp kind={connection.kind} missing={missing} />
      {place.url && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {/* Not `disabled` while it runs: the button keeps the focus of the person who pressed it */}
          <SecondaryButton className="min-h-8 !px-3 !text-label-sm aria-disabled:cursor-not-allowed aria-disabled:opacity-50" aria-disabled={busy || undefined} aria-label={t('specs.knowledge.places.closed.checkOf', { name: place.name })} onClick={() => void check()} data-place-check="">
            {t(busy ? 'specs.knowledge.places.closed.checking' : 'specs.knowledge.places.closed.check')}
          </SecondaryButton>
          <span role="status" data-press-result="">{said}</span>
        </div>
      )}
      <SpecsProblemNotice problem={problem} />
    </li>
  )
}

/** A site that is not in the list, by its address. */
function OtherSite({ orgId, connection, client, onFound }: CheckProps & { onFound(place: KnowledgePlace): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [address, setAddress] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ChooseProblem | null>(null)
  const [closed, setClosed] = useState<{ name: string; missing: readonly string[] } | null>(null)
  const [said, setSaid] = useState('')
  const running = useRef(false)

  async function find() {
    if (running.current) return
    const wanted = address.trim()
    setClosed(null)
    setSaid('')
    if (!wanted) return setError({ key: 'specs.knowledge.places.form.addressMissing', about: 'address' })
    running.current = true
    setBusy(true)
    setError(null)
    try {
      const { place, missingRights } = await client.call('specs.knowledgeConnections.findPlace', { params: { orgId, connectionId: connection.id }, body: { address: wanted } })
      if (place.reason === null) {
        onFound(place)
        setAddress(emptied(address))
        setSaid(t('specs.knowledge.places.address.added', { name: place.name }))
      } else setClosed({ name: place.name, missing: missingRights })
    } catch (failed) {
      setError(chooseProblem(failed))
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-md border border-border bg-sunken p-3" data-place-other="">
      <TextField
        id={`${id}-address`}
        label={t('specs.knowledge.places.address.label')}
        hint={t('specs.knowledge.places.address.hint')}
        error={error?.about === 'address' ? t(error.key, error.values) : null}
        value={address}
        maxLength={KNOWLEDGE_CONNECTION_LIMITS.addressChars}
        inputMode="url"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        onChange={(event) => setAddress(event.target.value)}
        enterKeyHint="go"
        onKeyDown={(event) => {
          // Enter looks it up, and does not send the dialog's form
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
          event.preventDefault()
          void find()
        }}
        data-place-address=""
      />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-label-sm">
        <SecondaryButton className="min-h-9 !px-3 !text-label-sm aria-disabled:cursor-not-allowed aria-disabled:opacity-50" aria-disabled={busy || undefined} onClick={() => void find()} data-place-find="">
          {t(busy ? 'specs.knowledge.places.address.looking' : 'specs.knowledge.places.address.look')}
        </SecondaryButton>
        <span role="status" data-press-result="" className="min-w-0 wrap-anywhere" data-place-address-said="">
          {said}
        </span>
      </div>
      {closed && (
        <div role="alert" className="flex min-w-0 flex-col gap-1 text-label-sm" data-place-address-closed="">
          <p className="font-medium text-destructive wrap-anywhere">{t('specs.knowledge.places.closed.title', { name: closed.name })}</p>
          <AccessHelp kind={connection.kind} missing={closed.missing} />
        </div>
      )}
      {error && error.about !== 'address' && <SpecsProblemNotice problem={error} />}
    </div>
  )
}
