/** `areas/<area>/releases`: which release each package works with and which one it replaced, all that are installed, and how a new one comes. */
import { useId, useRef, useState, type FormEvent } from 'react'
import { ApiError, type Answer } from '../../api/client.ts'
import type { ConsolePageProps } from '../../pages/index.ts'
import type { Times } from '../../runs/times.ts'
import { Dot } from '../../runs/pages/StateMark.tsx'
import { useTimes } from '../../runs/pages/useTimes.ts'
import { Section } from '../../inbox/pages/parts.tsx'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts, type Shown } from '../../state/console.tsx'
import { failureOf, isHeard, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { ListField, ListForm, useIsLong } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { Said } from '../../ui/Voice.tsx'
import { ActivateButton, mayChangeReleases, NotDone, type Release } from './ReleaseButtons.tsx'
import { StopButton } from './StopButton.tsx'
import { maySetStops, useStops } from './StopsThatHold.tsx'

const EVERY_MS = 10_000
/** More packages than this no area has at work. */
const MOST_ACTIVE = 200
const PAGE = 50

export function ReleaseList({ area, me }: Pick<ConsolePageProps, 'area' | 'me'>) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const [name, before] = [address.query().get('package') ?? '', address.query().get('before') ?? '']
  const active = useAnswer('releases.list', { params: { area: area.id }, query: { only: 'active', limit: MOST_ACTIVE } }, { every: EVERY_MS })
  const all = useAnswer('releases.list', { params: { area: area.id }, query: { limit: PAGE, ...(name && { package: name }), ...(before && { before }) } }, { every: EVERY_MS })
  const isLong = useIsLong(name + before !== '' || typeof all.data?.next === 'string')
  const stops = useStops(area.id)
  const refresh = (): void => {
    void active.refresh()
    void all.refresh()
  }
  const mayChange = mayChangeReleases(area.roles)
  const nothing = nothingOn(t, before, t('agents.releases.none'))
  const shown = all.data?.releases ?? []
  const actives = active.data?.releases ?? []
  // one that is not there any more can still stand in a link
  const packages = [...new Set([...(active.data?.packages ?? []), ...(name ? [name] : [])])].toSorted()
  const go = (query: Record<string, string>): void => {
    const text = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== '')).toString()
    address.go(areaPath(area.id, 'releases') + (text && `?${text}`))
  }
  const [last, first] = [shown.at(-1)?.installedAt, shown[0]?.installedAt]
  const times = useTimes(last, first)
  return (
    <Page
      title={t('releases.title')}
      actions={maySetStops(area.roles) && <StopButton area={area.id} me={me} targets={[{ covers: 'area', id: null, name: t('agents.stop.covers.area', { name: area.name }), openRuns: null }]} stops={stops} onStopped={() => void stops.refresh()} />}
    >
      <div className="max-w-5xl space-y-8">
        <Section title={t('agents.releases.active')}>
          <KnownPart known={active}>
            {actives.length === 0 ? (
              <Notice>{t(mayChange ? 'agents.releases.noneActive' : 'agents.releases.noneActive.others')}</Notice>
            ) : (
              <ul className="divide-y divide-subtle rounded-lg border bg-paper">
                {actives.map((release) => (
                  <Active key={release.id} area={area.id} release={release} times={times} mayChange={mayChange} at={active.at} refresh={refresh} />
                ))}
              </ul>
            )}
          </KnownPart>
        </Section>
        <Section title={t('agents.releases.all')}>
          {isLong && (
            <ListForm values={{ package: name }} from={before} found={all.data ? { count: shown.length, hasMore: all.data.next !== null, nothing } : null} send={t('inbox.list.show')} onSend={go}>
              <ListField label={t('agents.releases.package')} className="min-w-0 basis-64">
                <select name="package" className={FIELD}>
                  <option value="">{t('agents.releases.package.any')}</option>
                  {packages.map((one) => (
                    <option key={one} value={one}>
                      {visible(one)}
                    </option>
                  ))}
                </select>
              </ListField>
            </ListForm>
          )}
          <KnownPart known={all}>
            {shown.length === 0 ? (
              <Notice>{nothing}</Notice>
            ) : (
              <ul className="divide-y divide-subtle rounded-lg border bg-paper text-label">
                {shown.map((release) => (
                  <li key={release.id} className="grid gap-x-6 gap-y-1 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_12rem_minmax(0,1fr)]">
                    <Link to={areaPath(area.id, 'releases', release.id)} className="min-w-0 font-medium wrap-anywhere underline-offset-2 hover:underline">
                      {visible(release.package)} {release.version}
                    </Link>
                    <ReleaseState release={release} />
                    <span className="min-w-0 wrap-anywhere text-secondary">
                      {t('agents.release.installed', { at: times.moment(release.installedAt), who: whoIn(release.installedBy) })}
                      {release.openRuns > 0 && ` · ${t('agents.release.open', { count: release.openRuns })}`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <ListPages
              label={t('agents.releases.pages')}
              back={before ? { text: t('agents.releases.newest'), go: () => go({ package: name }) } : null}
              on={all.data?.next ? { text: t('agents.releases.older'), go: () => go({ package: name, before: all.data!.next! }) } : null}
            />
          </KnownPart>
        </Section>
        {mayChange && <Install area={area.id} me={me} refresh={refresh} />}
        <FromStudio area={area.id} mayInstall={mayChange} mayGiveRoles={area.roles.includes('administrator')} refresh={refresh} />
      </div>
    </Page>
  )
}

/** A person, an access key, or the watched folder. */
export const whoIn = ({ id, name }: Release['installedBy']): string => visible(name ?? id)

function Active({ area, release, times, mayChange, at, refresh }: { area: string; release: Release; times: Times; mayChange: boolean; at: number | null; refresh(): void }) {
  const { t } = useTexts()
  const { before, activated } = release
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 px-4 py-3">
      <div className="min-w-0 flex-1 basis-72">
        <Link to={areaPath(area, 'releases', release.id)} className="font-medium break-words underline-offset-2 hover:underline">
          {visible(release.package)} {release.version}
        </Link>
        {activated && (
          <p className="text-label break-words text-secondary">
            {t('agents.release.since', { at: times.moment(activated.at), who: whoIn(activated.by) })} <bdi>{visible(activated.reason)}</bdi>
          </p>
        )}
        <p className="text-label text-secondary">
          {t('agents.release.open', { count: release.openRuns })}
          {before && (
            <>
              {' · '}
              <Link to={areaPath(area, 'releases', before.id)} className="underline underline-offset-2">
                {t('agents.release.before', { version: before.version })}
              </Link>
            </>
          )}
        </p>
      </div>
      {mayChange && before && before.state !== 'revoked' && <ActivateButton area={area} package={release.package} release={before} active={release} isBack at={at} refresh={refresh} />}
    </li>
  )
}

const TONES = { installed: 'plain', retired: 'plain', revoked: 'bad' } as const

export function ReleaseState({ release }: { release: Pick<Release, 'state' | 'isActive'> }) {
  const { t } = useTexts()
  return (
    <span className="inline-flex items-center gap-2 text-label font-medium">
      <Dot tone={release.isActive ? 'good' : TONES[release.state]} />
      {t(release.isActive ? 'agents.release.state.active' : `agents.release.state.${release.state}`)}
    </span>
  )
}

type Installed = Pick<Release, 'id' | 'package' | 'version' | 'isActive'>

interface Installing {
  isBusy: boolean
  done: Installed | null
  failure: ApiError | Lost | null
  /** The page knows now that it was not done. */
  isHeard: boolean
}

/**
 * What came of it, for a file and for a release of Studio. `list` is what the page asks for all the time, and `find` finds in it what was `sent`, for an answer that
 * got lost.
 */
function useInstalling<Sent, Listed>(list: Pick<Shown<Listed>, 'data' | 'at'>, find: (sent: Sent, data: Listed) => Installed | null, refresh: () => void) {
  const [state, setState] = useState<Omit<Installing, 'isHeard'> & { sent: Sent | null }>({ isBusy: false, done: null, failure: null, sent: null })
  const isBusy = useRef(false)
  const install = async (sent: Sent | null, send: () => Promise<Answer<'releases.install'>>): Promise<void> => {
    if (isBusy.current) return
    isBusy.current = true
    const before = { isBusy: false, done: null, failure: null, sent }
    setState({ ...before, isBusy: true })
    try {
      const { release } = await send()
      setState({ ...before, done: release })
    } catch (error) {
      setState({ ...before, failure: failureOf(error) })
    } finally {
      isBusy.current = false
      refresh()
    }
  }
  const { sent, failure } = state
  const knows = failure instanceof Lost && isHeard(list.at, failure.since)
  const found = knows && sent !== null && list.data !== undefined ? find(sent, list.data) : null
  const outcome: Installing = found ? { isBusy: state.isBusy, done: found, failure: null, isHeard: true } : { ...state, isHeard: knows }
  return { outcome, install }
}

function Outcome({ area, outcome: { isBusy, done, failure, isHeard: isKnown } }: { area: string; outcome: Installing }) {
  const { t } = useTexts()
  return (
    <>
      {/* a box of its own: at its end this sentence is taken back, and is not heard after what became of it */}
      <Said isAside className="empty:hidden">
        {isBusy && <p className="text-label">{t('agents.install.busy')}</p>}
      </Said>
      <Said when={done?.id} className="empty:hidden">
        {done && (
          <Notice kind="good" title={t('agents.install.done', { release: `${visible(done.package)} ${done.version}` })}>
            {/* The same files once more, such as with a new signature: a release that works stays the active one */}
            <p>{t(done.isActive ? 'agents.install.done.active' : 'agents.install.done.more')}</p>
            <Link to={areaPath(area, 'releases', done.id)} className="font-medium underline underline-offset-2">
              {t(done.isActive ? 'agents.install.done.look' : 'agents.install.done.go')}
            </Link>
          </Notice>
        )}
      </Said>
      <div role="alert" className="empty:hidden">
        {failure && <NotDone failure={{ error: failure instanceof ApiError ? failure : null, isHeard: isKnown }} />}
      </div>
    </>
  )
}

/** A file can be large, and its signature is checked before the answer comes. */
const LONGEST_MS = 5 * 60_000

function Install({ area, me, refresh }: { area: string; me: { id: string }; refresh(): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  // the newest of all, whatever the page looks for
  const newest = useAnswer('releases.list', { params: { area }, query: { limit: PAGE } }, { every: EVERY_MS })
  const { install, outcome } = useInstalling(
    newest,
    (before: readonly string[], { releases }) => releases.find(({ id, installedBy }) => installedBy.id === me.id && !before.includes(id)) ?? null,
    () => {
      void newest.refresh()
      refresh()
    },
  )
  const id = useId()
  const [lacks, setLacks] = useState<'agents.install.missing' | 'agents.install.empty' | null>(null)
  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const file = new FormData(event.currentTarget).get('file')
    const isThere = file instanceof File && file.size > 0
    // no file chosen is one without a name
    setLacks(isThere ? null : file instanceof File && file.name !== '' ? 'agents.install.empty' : 'agents.install.missing')
    if (isThere) void install(newest.data?.releases.map(({ id }) => id) ?? null, () => client('releases.install', { params: { area }, body: file }, { timeoutMs: LONGEST_MS }))
  }
  return (
    <Section title={t('agents.install')}>
      <form onSubmit={submit} onChange={() => setLacks(null)} className="mb-3 flex flex-wrap items-end gap-3">
        <label className="min-w-0 text-label">
          <span className="mb-1 block text-secondary">{t('agents.install.file')}</span>
          <input name="file" type="file" accept=".gz,application/gzip" aria-invalid={lacks !== null} aria-describedby={lacks === null ? undefined : `${id}-problem`} className="max-w-full text-label file:me-3 file:rounded-md file:border file:border-control file:bg-paper file:px-3 file:py-1" />
        </label>
        <Button type="submit" disabled={outcome.isBusy}>
          {t('agents.install.now')}
        </Button>
        {lacks && (
          <p id={`${id}-problem`} role="alert" className="text-label font-medium text-destructive">
            {t(lacks)}
          </p>
        )}
      </form>
      <Outcome area={area} outcome={outcome} />
    </Section>
  )
}

/** Nothing stands here while this Runtime is not connected with Studio. */
function FromStudio({ area, mayInstall, mayGiveRoles, refresh }: { area: string; mayInstall: boolean; mayGiveRoles: boolean; refresh(): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const known = useAnswer('studio.releases', { params: { area } })
  const { install, outcome } = useInstalling(
    known,
    (digest: string, { releases }) => {
      const one = releases.find((release) => release.digest === digest)
      return one?.installed && !one.isSignedAgain ? { ...one, id: one.installed.id, isActive: one.installed.isActive } : null
    },
    () => {
      void known.refresh()
      refresh()
    },
  )
  const { connection, releases } = known.data ?? { connection: null, releases: [] }
  if (!connection) return null
  const more = releases.filter(({ installed, isSignedAgain, state: of }) => (installed === null || isSignedAgain) && of === 'published')
  const { organization, isSignerTrusted, isOnPages } = connection
  return (
    <Section title={t('agents.studio')}>
      {more.length > 0 && isSignerTrusted === false && (
        <div className="mb-3">
          <Notice title={t('agents.studio.notTrusted', { organization: visible(organization) })}>
            <p>{t(isOnPages ? 'agents.studio.notTrusted.page' : 'agents.studio.notTrusted.file')}</p>
            {isOnPages && (
              <p>
                <Link to={areaPath(area, 'studio')} className="font-medium underline underline-offset-2">
                  {t('agents.studio.toPage')}
                </Link>
              </p>
            )}
          </Notice>
        </div>
      )}
      {more.length === 0 ? (
        <p className="text-label">{t('agents.studio.none')}</p>
      ) : (
        <ul className="mb-3 divide-y divide-subtle rounded-lg border bg-paper text-label">
          {more.map(({ digest, package: name, version, installed }) => (
            <li key={digest} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2">
              <div className="min-w-0 flex-1 basis-72">
                <span className="font-medium break-words">
                  {visible(name)} {version}
                </span>
                {/* the same files: whoever installs them changes nothing about what the agents do */}
                {installed && <p className="text-secondary">{t(installed.state === 'revoked' ? 'agents.studio.again.revoked' : 'agents.studio.again')}</p>}
              </div>
              {mayInstall && (
                <Button aria-label={t(installed ? 'agents.studio.again.install' : 'agents.studio.install', { release: `${visible(name)} ${version}` })} disabled={outcome.isBusy} onClick={() => void install(digest, () => client('studio.install', { params: { area, digest } }, { timeoutMs: LONGEST_MS }))}>
                  {t('agents.install.now')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {more.length > 0 && !mayInstall && (
        <p className="text-label text-secondary">
          {t('agents.studio.whoInstalls')}
          {/* an administrator who set up the area alone would else look for a button that only a role brings */}
          {mayGiveRoles && (
            <>
              {' '}
              <Link to={areaPath(area, 'access')} className="underline underline-offset-2">
                {t('agents.studio.whoInstalls.give')}
              </Link>
            </>
          )}
        </p>
      )}
      <Outcome area={area} outcome={outcome} />
    </Section>
  )
}
