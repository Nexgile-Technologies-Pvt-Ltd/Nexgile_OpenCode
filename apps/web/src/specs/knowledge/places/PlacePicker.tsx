/**
 * Choosing where files are copied from (SRC-3.2, #899): a connection, then its sites, their libraries and folders, each a
 * button that opens it. A library or a folder is chosen as a whole; what is left out of it comes after.
 *
 * A site the app may not read is in the list and cannot be opened: it says which right is missing, what the customer's
 * administrator does about it, with the guide, and **Check again**. A site that is not in the list is looked up by its
 * address; one that can be read joins the list.
 *
 * Everything is a button or a field in the order it is read, so the keyboard needs no keys of its own. The focus moves to
 * the heading of what was opened, and back to its button on the way up; how many places are there is read out.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight, CircleAlert, ExternalLink } from 'lucide-react'
import { KNOWLEDGE_CONNECTION_LIMITS, type KnowledgeConnection, type KnowledgeConnectionKind, type KnowledgePlace, type PlatformClient } from '@nexgile/platform-client'
import { CONNECTION_GUIDES, guidePath } from '../../../guides/guides'
import { formatNumber } from '../../../format'
import { Notice, SecondaryButton, TextField } from '../../../pages/page-parts'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../../components/parts'
import { connectionsPath } from '../../paths'
import { placeConnections, placeKindKey, placeProblem, type PlaceProblem, type Trail } from './places-model'
import { usePlaces, type PlacesState } from './use-places'

export interface PickedPlace {
  connection: KnowledgeConnection
  /** The site, and what was opened of it, the chosen place last. */
  trail: Trail
}

export interface PlacePickerProps {
  orgId: string
  orgSlug: string
  client: Pick<PlatformClient, 'call'>
  onPick(picked: PickedPlace): void
}

const LINK = 'inline-flex min-h-6 items-center gap-1.5 rounded font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

export function PlacePicker({ orgId, orgSlug, client, onPick }: PlacePickerProps) {
  const { t } = useTranslation()
  const id = useId()
  const [connections, setConnections] = useState<KnowledgeConnection[] | null>(null)
  const [problem, setProblem] = useState<PlaceProblem | null>(null)
  const [connectionId, setConnectionId] = useState<string | null>(null)

  const read = useCallback(async () => {
    setConnections(null)
    setProblem(null)
    try {
      const mine = placeConnections((await client.call('specs.knowledgeConnections.list', { params: { orgId } })).connections)
      setConnections(mine)
      setConnectionId(mine[0]?.id ?? null)
    } catch (error) {
      setProblem(placeProblem(error))
    }
  }, [client, orgId])
  useEffect(() => void read(), [read])

  if (problem) return <SpecsProblemNotice problem={problem} onRetry={() => void read()} />
  if (connections === null) return <SkeletonRows rows={3} label={t('specs.knowledge.places.loading')} />
  const connection = connections.find((c) => c.id === connectionId)
  if (!connection) {
    return (
      <Notice tone="info">
        {t('specs.knowledge.places.noConnection')}{' '}
        <ShellLink href={connectionsPath(orgSlug)} className="underline underline-offset-2" data-place-connect="">
          {t('specs.knowledge.places.connect')}
        </ShellLink>
      </Notice>
    )
  }
  return (
    <>
      {connections.length > 1 && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-connection`} className="text-label-sm font-medium">
            {t('specs.knowledge.places.connection')}
          </label>
          <select
            id={`${id}-connection`}
            value={connection.id}
            onChange={(event) => setConnectionId(event.target.value)}
            className="h-9 min-w-0 max-w-full rounded-md border border-border bg-background px-2 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent"
            data-place-connection=""
          >
            {connections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      )}
      <Browser key={connection.id} orgId={orgId} connection={connection} client={client} onPick={(trail) => onPick({ connection, trail })} />
    </>
  )
}

function Browser({ orgId, connection, client, onPick }: { orgId: string; connection: KnowledgeConnection; client: Pick<PlatformClient, 'call'>; onPick(trail: Trail): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const [trail, setTrail] = useState<Trail>([])
  const here = trail[trail.length - 1] ?? null
  const places = usePlaces(client, orgId, connection.id, here?.id ?? null)
  const { state } = places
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

  function onChecked(place: KnowledgePlace) {
    back.current = place.id
    setOpened(t('specs.knowledge.places.closed.open', { name: place.name }))
    places.put(place)
  }

  useEffect(() => {
    if (!moved.current) return
    moved.current = false
    heading.current?.focus()
  }, [trail])
  useEffect(() => {
    if (state.status !== 'ready' || !back.current) return
    const wanted = back.current
    back.current = null
    // Only while the person is still where the change left them
    if (document.activeElement === heading.current || document.activeElement === document.body || !document.activeElement?.isConnected) list.current?.querySelector<HTMLElement>(`[data-place-open="${CSS.escape(wanted)}"]`)?.focus()
  }, [state])

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {trail.length > 0 && (
        <nav aria-label={t('specs.knowledge.places.path')} className="min-w-0 text-label-sm" data-place-path="">
          <ol className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1">
            {[null, ...trail].map((place, i) => (
              <li key={place?.id ?? 'top'} className="flex min-w-0 items-center gap-1">
                {i > 0 && <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-foreground/60" />}
                {i < trail.length ? (
                  <button type="button" className={`${LINK} min-w-0 text-left wrap-anywhere`} onClick={() => go(trail.slice(0, i))} data-place-up={i}>
                    {place?.name ?? t('specs.knowledge.places.top')}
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
        <h3 id={`${id}-here`} ref={heading} tabIndex={-1} className="min-w-0 rounded text-label font-semibold outline-none wrap-anywhere focus-visible:ring-2 focus-visible:ring-accent" data-place-here="">
          {here ? here.name : t('specs.knowledge.places.top')}
        </h3>
        {here?.canChoose && (
          <SecondaryButton className="min-h-9 !px-3 !text-label-sm" aria-label={t('specs.knowledge.places.chooseOf', { name: here.name })} onClick={() => onPick(trail)} data-place-choose-here="">
            {t(here.kind === 'library' ? 'specs.knowledge.places.chooseLibrary' : 'specs.knowledge.places.chooseFolder')}
          </SecondaryButton>
        )}
      </div>
      <p role="status" className="sr-only" data-place-said="">
        {state.status === 'ready' ? t('specs.knowledge.places.found', { count: state.places.length, number: formatNumber(state.places.length, { locale }), where: here?.name ?? connection.name }) : ''} {opened}
      </p>
      {state.status === 'loading' && <SkeletonRows rows={4} label={t('specs.knowledge.places.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={state.problem} onRetry={places.reload} />}
      {state.status === 'ready' && state.places.length === 0 && (
        <p className="text-label-sm" data-place-none="">
          {t(state.next ? 'specs.knowledge.places.noneYet' : here === null ? 'specs.knowledge.places.noSites' : here.kind === 'site' ? 'specs.knowledge.places.noLibraries' : 'specs.knowledge.places.noFolders')}
        </p>
      )}
      {state.status === 'ready' && state.places.length > 0 && (
        <ul ref={list} aria-labelledby={`${id}-here`} className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border" data-place-list="">
          {state.places.map((place) =>
            place.access === 'none' ? (
              <ClosedPlace key={place.id} orgId={orgId} connection={connection} place={place} client={client} onChecked={onChecked} />
            ) : (
              <li key={place.id} className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-2 text-label-sm" data-place={place.kind}>
                {place.canOpen ? (
                  <button type="button" className={`${LINK} min-w-0 flex-1 basis-40 text-left`} onClick={() => go([...trail, place])} data-place-open={place.id}>
                    <span className="min-w-0 wrap-anywhere">{place.name}</span>
                    <ChevronRight aria-hidden="true" className="size-4 shrink-0" />
                  </button>
                ) : (
                  <span className="min-w-0 flex-1 basis-40 font-medium wrap-anywhere">{place.name}</span>
                )}
                <span className="flex shrink-0 items-center gap-3">
                  <span className="text-foreground/70">{t(placeKindKey(place.kind))}</span>
                  {place.canChoose && (
                    <SecondaryButton className="min-h-8 !px-3 !text-label-sm" aria-label={t('specs.knowledge.places.chooseOf', { name: place.name })} onClick={() => onPick([...trail, place])} data-place-choose={place.id}>
                      {t('specs.knowledge.places.choose')}
                    </SecondaryButton>
                  )}
                </span>
              </li>
            ),
          )}
        </ul>
      )}
      <MorePlaces state={state} onMore={places.more} />
      {here === null && state.status !== 'loading' && <OtherSite orgId={orgId} connection={connection} client={client} onFound={places.put} />}
    </div>
  )
}

export function MorePlaces({ state, onMore }: { state: PlacesState; onMore(): void }) {
  const { t } = useTranslation()
  if (state.status !== 'ready' || state.next === null) return null
  return (
    <div className="flex flex-col items-start gap-2">
      <SpecsProblemNotice problem={state.moreProblem} />
      <SecondaryButton
        className="min-h-9 !px-3 !text-label-sm aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
        aria-disabled={state.more || undefined}
        onClick={() => {
          if (!state.more) onMore()
        }}
        data-place-more=""
      >
        {t(state.more ? 'specs.knowledge.places.loading' : 'specs.knowledge.places.more')}
      </SecondaryButton>
    </div>
  )
}

/** What the customer's administrator does so that the app may read a site, by what is missing. */
export function AccessHelp({ kind, missing }: { kind: KnowledgeConnectionKind; missing: readonly string[] }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col items-start gap-1" data-place-help={missing.length > 0 ? 'rights' : 'role'}>
      <p>{missing.length > 0 ? t('specs.knowledge.places.closed.rights', { rights: missing.join(', ') }) : t('specs.knowledge.places.closed.role')}</p>
      <a href={guidePath(CONNECTION_GUIDES[kind])} target="_blank" rel="noopener" className={`${LINK} text-accent`} data-place-guide="">
        {t('specs.knowledge.places.closed.guide')}
        <ExternalLink aria-hidden="true" className="size-4 shrink-0" />
      </a>
    </div>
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
  const [problem, setProblem] = useState<PlaceProblem | null>(null)
  const [said, setSaid] = useState('')

  async function check() {
    if (busy || !place.url) return
    setBusy(true)
    setProblem(null)
    setSaid('')
    try {
      const found = await client.call('specs.knowledgePlaces.find', { params: { orgId, connectionId: connection.id }, body: { address: place.url } })
      if (found.place.access === 'read') return onChecked(found.place)
      setMissing(found.missingRights)
      setSaid(t('specs.knowledge.places.closed.still', { name: place.name }))
    } catch (error) {
      setProblem(placeProblem(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className="flex min-w-0 flex-col gap-2 px-3 py-2 text-label-sm" data-place={place.kind} data-place-closed="">
      <p className="flex min-w-0 items-start gap-1.5 font-medium text-destructive">
        <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span className="min-w-0 wrap-anywhere">{t('specs.knowledge.places.closed.title', { name: place.name })}</span>
      </p>
      <AccessHelp kind={connection.kind} missing={missing} />
      {place.url && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {/* Not `disabled` while it runs: the button keeps the focus of the person who pressed it */}
          <SecondaryButton className="min-h-8 !px-3 !text-label-sm aria-disabled:cursor-not-allowed aria-disabled:opacity-50" aria-disabled={busy || undefined} aria-label={t('specs.knowledge.places.closed.checkOf', { name: place.name })} onClick={() => void check()} data-place-check="">
            {t(busy ? 'specs.knowledge.places.closed.checking' : 'specs.knowledge.places.closed.check')}
          </SecondaryButton>
          <span role="status">{said}</span>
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
  const [error, setError] = useState<PlaceProblem | null>(null)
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
      const { place, missingRights } = await client.call('specs.knowledgePlaces.find', { params: { orgId, connectionId: connection.id }, body: { address: wanted } })
      if (place.access === 'read') {
        onFound(place)
        setAddress('')
        setSaid(t('specs.knowledge.places.address.added', { name: place.name }))
      } else setClosed({ name: place.name, missing: missingRights })
    } catch (failed) {
      setError(placeProblem(failed))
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
        <span role="status" className="min-w-0 wrap-anywhere" data-place-address-said="">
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
