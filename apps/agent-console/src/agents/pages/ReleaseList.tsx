/** `areas/<area>/releases`: which release each package works with and which one it replaced, all that are installed, and how a new one comes. */
import { useRef, useState, type FormEvent } from 'react'
import { ApiError, type Answer } from '../../api/client.ts'
import type { ConsolePageProps } from '../../pages/index.ts'
import type { Times } from '../../runs/times.ts'
import { Dot } from '../../runs/pages/StateMark.tsx'
import { useTimes } from '../../runs/pages/useTimes.ts'
import { Section } from '../../inbox/pages/parts.tsx'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { ListField, ListForm, useIsLong } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart, Page } from '../../ui/Page.tsx'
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
      title={t('agents.releases')}
      actions={maySetStops(area.roles) && <StopButton area={area.id} me={me} targets={[{ covers: 'area', id: null, name: t('agents.stop.covers.area', { name: area.name }), openRuns: null }]} stops={stops} onStopped={() => void stops.refresh()} />}
    >
      <div className="max-w-5xl space-y-8">
        <Section title={t('agents.releases.active')}>
          <KnownPart known={active}>
            {actives.length === 0 ? (
              <Notice>{t('agents.releases.noneActive')}</Notice>
            ) : (
              <ul className="divide-y divide-subtle rounded-lg border bg-paper">
                {actives.map((release) => (
                  <Active key={release.id} area={area.id} release={release} times={times} mayChange={mayChange} onDone={refresh} />
                ))}
              </ul>
            )}
          </KnownPart>
        </Section>
        <Section title={t('agents.releases.all')}>
          {isLong && (
            <ListForm values={{ package: name }} send={t('inbox.list.show')} onSend={go}>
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
              <Notice>{t('agents.releases.none')}</Notice>
            ) : (
              <ul className="divide-y divide-subtle rounded-lg border bg-paper text-label">
                {shown.map((release) => (
                  <li key={release.id} className="grid gap-x-6 gap-y-1 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_12rem_minmax(0,1fr)]">
                    <Link to={areaPath(area.id, 'releases', release.id)} className="font-medium break-words underline-offset-2 hover:underline">
                      {visible(release.package)} {release.version}
                    </Link>
                    <ReleaseState release={release} />
                    <span className="break-words text-secondary">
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
        {mayChange && <Install area={area.id} onDone={refresh} />}
        <FromStudio area={area.id} mayInstall={mayChange} onDone={refresh} />
      </div>
    </Page>
  )
}

/** A person, an access key, or the watched folder. */
export const whoIn = ({ id, name }: Release['installedBy']): string => visible(name ?? id)

function Active({ area, release, times, mayChange, onDone }: { area: string; release: Release; times: Times; mayChange: boolean; onDone(): void }) {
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
      {mayChange && before && before.state !== 'revoked' && <ActivateButton area={area} package={release.package} release={before} active={release} isBack onDone={onDone} />}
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

type Installed = Answer<'releases.install'>

/** What came of it, for a file and for a release of Studio. */
function useInstalling(onDone: () => void) {
  const [state, setState] = useState<{ isBusy: boolean; done?: Installed; error?: ApiError | null }>({ isBusy: false })
  const isBusy = useRef(false)
  const install = async (send: () => Promise<Installed>): Promise<void> => {
    if (isBusy.current) return
    isBusy.current = true
    setState({ isBusy: true })
    try {
      setState({ isBusy: false, done: await send() })
    } catch (error) {
      setState({ isBusy: false, error: error instanceof ApiError ? error : null })
    } finally {
      isBusy.current = false
      onDone()
    }
  }
  return { ...state, install }
}

function Outcome({ area, state }: { area: string; state: Omit<ReturnType<typeof useInstalling>, 'install'> }) {
  const { t } = useTexts()
  const { isBusy, done, error } = state
  return (
    <div aria-live="polite" className="empty:hidden">
      {isBusy && <p className="text-label">{t('agents.install.busy')}</p>}
      {done && (
        <Notice kind="good" title={t('agents.install.done', { release: `${visible(done.release.package)} ${done.release.version}` })}>
          {/* The same files once more, such as with a new signature: a release that works stays the active one */}
          <p>{t(done.release.isActive ? 'agents.install.done.active' : 'agents.install.done.more')}</p>
          <Link to={areaPath(area, 'releases', done.release.id)} className="font-medium underline underline-offset-2">
            {t(done.release.isActive ? 'agents.install.done.look' : 'agents.install.done.go')}
          </Link>
        </Notice>
      )}
      {error !== undefined && <NotDone failure={{ error }} />}
    </div>
  )
}

/** A file can be large, and its signature is checked before the answer comes. */
const LONGEST_MS = 5 * 60_000

function Install({ area, onDone }: { area: string; onDone(): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const { install, ...state } = useInstalling(onDone)
  const [isMissing, setMissing] = useState(false)
  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const file = new FormData(event.currentTarget).get('file')
    const isThere = file instanceof File && file.size > 0
    setMissing(!isThere)
    if (isThere) void install(() => client('releases.install', { params: { area }, body: file }, { timeoutMs: LONGEST_MS }))
  }
  return (
    <Section title={t('agents.install')}>
      <form onSubmit={submit} className="mb-3 flex flex-wrap items-end gap-3">
        <label className="min-w-0 text-label">
          <span className="mb-1 block text-secondary">{t('agents.install.file')}</span>
          <input name="file" type="file" accept=".gz,application/gzip" aria-invalid={isMissing} className="max-w-full text-label file:me-3 file:rounded-md file:border file:border-control file:bg-paper file:px-3 file:py-1" />
        </label>
        <Button type="submit" disabled={state.isBusy}>
          {t('agents.install.now')}
        </Button>
        {isMissing && (
          <p role="alert" className="text-label font-medium text-destructive">
            {t('agents.install.missing')}
          </p>
        )}
      </form>
      <Outcome area={area} state={state} />
    </Section>
  )
}

/** Nothing stands here while this Runtime is not connected with Studio. */
function FromStudio({ area, mayInstall, onDone }: { area: string; mayInstall: boolean; onDone(): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const known = useAnswer('studio.releases', { params: { area } })
  const { install, ...state } = useInstalling(() => {
    void known.refresh()
    onDone()
  })
  const { connection, releases } = known.data ?? { connection: null, releases: [] }
  if (!connection) return null
  const more = releases.filter(({ installed, state: of }) => installed === null && of === 'published')
  return (
    <Section title={t('agents.studio')}>
      {more.length === 0 ? (
        <p className="text-label">{t('agents.studio.none')}</p>
      ) : (
        <ul className="mb-3 divide-y divide-subtle rounded-lg border bg-paper text-label">
          {more.map(({ digest, package: name, version }) => (
            <li key={digest} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2">
              <span className="min-w-0 font-medium break-words">
                {visible(name)} {version}
              </span>
              {mayInstall && (
                <Button aria-label={t('agents.studio.install', { release: `${visible(name)} ${version}` })} disabled={state.isBusy} onClick={() => void install(() => client('studio.install', { params: { area, digest } }, { timeoutMs: LONGEST_MS }))}>
                  {t('agents.install.now')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <Outcome area={area} state={state} />
    </Section>
  )
}
