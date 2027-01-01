/** `releases/<release>`: who signed it, whether it can work here, what its tests say, and what it does that the active one does not. */
import { useEffect, useState } from 'react'
import { onePath } from '../../connections/address.ts'
import { newPath } from '../../connections/new-path.ts'
import { mayConnect } from '../../http-services/address.ts'
import { inWords } from '../../i18n/in-words.ts'
import { accessPath, nameOf } from '../../identities/address.ts'
import { mayGiveAccess } from '../../identities/draft.ts'
import { Section } from '../../inbox/pages/parts.tsx'
import { type AreaOfMe, isHere, maySee } from '../../pages/index.ts'
import { useTimes } from '../../runs/pages/useTimes.ts'
import { eachOnce } from '../../runs/used.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { ownerName, visible } from '../../ui/outside.ts'
import { KnownPart, Page } from '../../ui/Page.tsx'
import type { Answer } from '../../api/client.ts'
import { basePath, newBasePath } from '../../knowledge/address.ts'
import { titleOf } from '../../new-parts/title.ts'
import { ClosedBases } from './ClosedBases.tsx'
import { Comparison } from './Comparison.tsx'
import { ActivateButton, DeleteButton, mayChangeReleases, RetireButton } from './ReleaseButtons.tsx'
import { ReleaseState, whoIn } from './ReleaseList.tsx'
import { StopButton } from './StopButton.tsx'
import { maySetStops, StopsThatHold, useStops } from './StopsThatHold.tsx'

type OneRelease = Answer<'releases.get'>
const EVERY_MS = 10_000

export function ReleasePage({ area, me, id }: { area: AreaOfMe; me: { id: string }; id: string }) {
  const texts = useTexts()
  const { t } = texts
  const { address, voice } = useConsole()
  const known = useAnswer('releases.get', { params: { area: area.id, release: id } }, { every: EVERY_MS })
  const release = known.data
  const called = release ? `${visible(release.package)} ${release.version}` : ''
  const others = useAnswer('releases.list', { params: { area: area.id }, query: { only: 'active', limit: 200 } }, { every: EVERY_MS })
  const active = others.data?.releases.find((one) => one.package === release?.package) ?? null
  // when somebody activates it, the list can say so before the release itself does, and nothing is compared with itself
  const isActive = release?.isActive || active?.id === id
  const stops = useStops(area.id)
  const holding = (stops.data?.stops ?? []).filter((stop) => stop.covers === 'release' && stop.id === id)
  const refresh = (): void => {
    void known.refresh()
    void others.refresh()
    void stops.refresh()
  }
  const mayChange = mayChangeReleases(area.roles)
  const toList = (): void => address.go(areaPath(area.id, 'releases'))
  // this person deletes it, and the news comes before the answer, or instead of it
  const [deleting, setDeleting] = useState<string | null>(null)
  const wasDeleted = deleting !== null && known.error?.code === 'not_found'
  useEffect(() => {
    if (!wasDeleted) return
    voice.say(t('agents.release.delete.done', { release: deleting }))
    toList()
  }, [wasDeleted])
  return (
    <Page
      title={release ? called : t('agents.release.one')}
      known={wasDeleted ? undefined : known}
      actions={
        release && maySetStops(area.roles) && <StopButton area={area.id} me={me} targets={[{ covers: 'release', id, name: t('agents.stop.covers.release', { name: called }), openRuns: release.openRuns }]} stops={stops} onStopped={refresh} />
      }
    >
      {release && (
        <div className="max-w-3xl space-y-6">
          {holding.length > 0 && (
            <Section title={t('agents.stops.ofAgent')}>
              <StopsThatHold area={area} stops={holding} names={new Map([[`release:${id}`, called]])} at={stops.at} refresh={refresh} />
            </Section>
          )}
          <Head release={release} />
          <Missing area={area} release={release} />
          <NotHereYet release={release} />
          <NoAccess area={area} release={release} />
          <NoAccount area={area} release={release} />
          <NotAsked area={area} release={release} />
          {mayChange && others.data && (
            <div className="flex flex-wrap gap-3">
              {!release.isActive && release.state !== 'revoked' && (
                <ActivateButton area={area.id} package={release.package} release={release} active={active} isBack={active?.before?.id === id} isMain at={known.at} refresh={refresh} />
              )}
              {release.state === 'installed' && <RetireButton area={area.id} package={release.package} release={release} isActive={release.isActive} openRuns={release.openRuns} at={known.at} refresh={refresh} />}
              {!release.isActive && release.openRuns === 0 && <DeleteButton area={area.id} package={release.package} release={release} at={known.at} refresh={refresh} onLeave={(is) => setDeleting(is ? called : null)} onDone={toList} />}
            </div>
          )}
          <Section title={t(isActive ? 'agents.changes.ofActive' : 'agents.changes')}>
            {/* a comparison takes the Runtime seconds: it waits until it is known which one is active, and another one comes only when that changes */}
            {isActive || others.data || others.error ? (
              <Comparison key={isActive ? 'the one before' : active?.id} area={area.id} release={id} from={isActive ? undefined : active?.id} />
            ) : (
              <KnownPart known={others}>{null}</KnownPart>
            )}
          </Section>
          {release.tests?.result != null && <Report area={area.id} release={id} />}
          <p className="border-t border-subtle pt-4">
            <Link to={areaPath(area.id, 'releases')} className="underline underline-offset-2">
              {t('agents.release.toList')}
            </Link>
          </p>
        </div>
      )}
    </Page>
  )
}

function Head({ release }: { release: OneRelease }) {
  const { t, language } = useTexts()
  const list = new Intl.ListFormat(language)
  const { activated, tests } = release
  const moments = [release.signedAt, release.installedAt, activated?.at, tests?.testedAt].filter((at) => at != null).sort()
  const times = useTimes(moments[0], moments.at(-1))
  const rows: Array<[string, string]> = [
    ...(release.releasedBy === null ? [] : [[t('agents.release.head.released'), visible(ownerName(release.releasedBy))] as [string, string]]),
    [t('agents.release.head.signed'), t('agents.release.by', { who: visible(release.signer), at: times.moment(release.signedAt) })],
    [t('agents.release.head.installed'), t('agents.release.by', { who: whoIn(release.installedBy), at: times.moment(release.installedAt) })],
    ...(activated ? [[t('agents.release.head.activated'), `${t('agents.release.by', { who: whoIn(activated.by), at: times.moment(activated.at) })}: ${visible(activated.reason)}`] as [string, string]] : []),
    [t('agents.release.head.runs'), t('agents.release.open', { count: release.openRuns })],
    ...(release.uses.length > 0 ? [[t('agents.release.head.uses'), list.format(eachOnce(release.uses).map(({ package: other, range, version }) => (version === null ? t('agents.release.uses.none', { package: visible(other), range: visible(range) }) : `${visible(other)} ${version}`)))] as [string, string]] : []),
    ...(release.usedBy.length > 0 ? [[t('agents.release.head.usedBy'), list.format(release.usedBy.map((one) => visible(one.package)))] as [string, string]] : []),
    [t('agents.release.head.tests'), tests === null ? t('agents.release.tests.notAsked') : tests.result === null ? t('agents.release.tests.none') : t(`agents.release.tests.${tests.result}`) + (tests.testedAt === null ? '' : ` · ${times.moment(tests.testedAt)}`)],
  ]
  return (
    <section aria-label={t('agents.release.one')}>
      <p className="mb-2">
        <ReleaseState release={release} />
      </p>
      {release.stateReason && <p className="mb-3 break-words">{visible(release.stateReason)}</p>}
      <dl className="divide-y divide-subtle rounded-lg border bg-paper text-label">
        {rows.map(([name, value]) => (
          <div key={name} className="grid gap-x-4 px-4 py-2 sm:grid-cols-[11rem_minmax(0,1fr)]">
            <dt className="text-secondary">{name}</dt>
            <dd className="min-w-0 wrap-anywhere">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

/** What stands in the way, before somebody presses the button. */
function Missing({ area, release }: { area: AreaOfMe; release: OneRelease }) {
  const texts = useTexts()
  const { t, language } = texts
  const list = (names: readonly string[]): string => new Intl.ListFormat(language).format(names.map(visible))
  const { missingBases = [], missingPackages = [] } = release
  // the administrator who could add them finds no button there
  const isClosed = release.missingConnections.length > 0 && !mayConnect(area) && maySee({ needs: 'connections.save' }, area.roles)
  const unapproved = missingBases.filter(({ why }) => why === 'not_approved')
  const closedAs = (as: 'not_for_them' | 'not_in_all') => missingBases.flatMap(({ base, why, roles }) => (why === as && roles ? [{ base, roles }] : []))
  const [closed, partly] = [closedAs('not_for_them'), closedAs('not_in_all')]
  // it stops nobody who knows it, and then the steps that bring a document there fail
  const takesNothing = missingBases.filter(({ why }) => why === 'takes_nothing')
  const reasons = release.isActive ? [] : (release.tests?.reasons ?? [])
  const says = [
    ...(release.canBeOpened ? [] : [t('agents.release.refused.release_unusable')]),
    ...(release.missingConnections.length > 0 ? [t('agents.release.missing.connections', { names: list(release.missingConnections) })] : []),
    ...(isClosed ? [t('agents.release.missing.connections.off')] : []),
    ...(release.missingModels.length > 0 ? [t('agents.release.missing.models', { names: list(release.missingModels) })] : []),
    ...(release.missingLabels ?? []).map(({ role, agent, labels }) => t('agents.release.missing.labels', { role: visible(role), agent: visible(agent), names: list(labels) })),
    ...(release.missingTools ?? []).map(({ role, agent, model }) => t('agents.release.missing.tools', { role: visible(role), agent: visible(agent), model: visible(model) })),
    ...missingBases.flatMap(({ base, why }) => (why === 'not_there' || why === 'not_open' || why === 'no_label' ? [t(`agents.release.missing.base.${why}`, { base: visible(base) })] : [])),
    ...(release.missingFeatures ? [t('agents.release.missing.features', { names: list(release.missingFeatures.map((name) => t('runs.quoted', { text: titleOf(texts, name) }))) })] : []),
    ...missingPackages.flatMap(({ why, package: other, called, message }) => (isLater(why) ? [] : [`${t(`agents.release.missing.package.${why}`, { package: visible(other), name: visible(called?.id ?? '') })} ${visible(message)}`])),
    ...reasons.map(({ message }) => visible(message)),
  ]
  return (
    <>
      {says.length > 0 && (
        <Notice kind="bad" title={t(release.isActive ? 'agents.release.missing.active' : 'agents.release.missing')}>
          <ul className="ms-4 list-disc break-words">
            {says.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
          {mayConnect(area) &&
            (release.missingSystems ?? []).map(({ connection, ...system }) => (
              <p key={connection}>
                <Link to={newPath(area.id, { ...system, name: connection, back: `releases/${release.id}` })} className="inline-flex min-h-6 items-center font-medium underline underline-offset-2 pointer-coarse:min-h-11">
                  {t('agents.release.missing.connection.add', { name: visible(connection) })}
                </Link>
              </p>
            ))}
          {mayConnect(area) && release.missingConnections.length > 0 && (
            <p>
              <Link to={`${areaPath(area.id, 'connections')}?list=choices`} className="inline-flex min-h-6 items-center font-medium underline underline-offset-2 pointer-coarse:min-h-11">{t('agents.release.missing.connection.choices')}</Link>
            </p>
          )}
          {(release.missingFeatures || isClosed) && area.roles.includes('administrator') && (
            <p>
              <Link to={areaPath(area.id, 'new-parts')} className="inline-flex min-h-6 items-center font-medium underline underline-offset-2 pointer-coarse:min-h-11">
                {t('agents.release.missing.features.go')}
              </Link>
            </p>
          )}
          {area.roles.some((role) => role === 'administrator' || role === 'builder') &&
            missingBases.filter(({ why }) => why === 'not_there').map(({ base, roles }) => (
              <p key={base}>
                <Link to={newBasePath(area.id, base, roles, release.id)} className="inline-flex min-h-6 items-center font-medium underline underline-offset-2 pointer-coarse:min-h-11">
                  {t('agents.release.missing.base.make', { base: visible(base) })}
                </Link>
              </p>
            ))}
        </Notice>
      )}
      {release.missingKeys && (
        <Notice>
          <p>{t('agents.release.missing.keys', { names: list(release.missingKeys) })}</p>
          {!isHere({ feature: 'connections' }, area) && <p>{t('agents.release.missing.keys.noPage', { part: titleOf(texts, 'connections') })}</p>}
        </Notice>
      )}
      {release.missingReserves.length > 0 && <Notice>{t('agents.release.missing.reserves', { names: list(release.missingReserves) })}</Notice>}
      {unapproved.length > 0 && (
        <Notice kind={release.isActive ? 'bad' : 'info'} title={t('agents.release.bases')}>
          <ul className="ms-4 list-disc break-words">
            {unapproved.map(({ base }) => (
              <li key={base}>{t('agents.release.bases.one', { base: visible(base) })}</li>
            ))}
          </ul>
        </Notice>
      )}
      {takesNothing.length > 0 && (
        <Notice kind={release.isActive ? 'bad' : 'info'} title={t('agents.release.bases.takesNothing')}>
          <ul className="ms-4 list-disc break-words">
            {takesNothing.map(({ base }) => (
              <li key={base}>
                <span id={`takes-nothing-${base}`}>{t('agents.release.bases.takesNothing.one', { base: visible(base) })}</span>{' '}
                <Link to={basePath(area.id, base, 'who')} aria-describedby={`takes-nothing-${base}`} className="font-medium underline underline-offset-2">
                  {t('agents.release.bases.takesNothing.open')}
                </Link>
              </li>
            ))}
          </ul>
          <p>{t('agents.release.bases.takesNothing.who')}</p>
        </Notice>
      )}
      {closed.length > 0 && (
        <Notice kind={release.isActive ? 'bad' : 'info'} title={t('agents.forThem.title')}>
          <ClosedBases area={area} bases={closed} />
        </Notice>
      )}
      {partly.length > 0 && (
        <Notice title={t('agents.forThem.partly.title')}>
          <ClosedBases area={area} bases={partly} isPartly />
        </Notice>
      )}
    </>
  )
}

const isLater = (why: string): why is 'not_active' | 'no_release' => why === 'not_active' || why === 'no_release'

/** Packages that it uses and that nobody can use here yet. That stops nobody who knows it, and then the steps that need them fail. */
function NotHereYet({ release: { isActive, missingPackages = [] } }: { release: OneRelease }) {
  const { t } = useTexts()
  const later = missingPackages.filter(({ why }) => isLater(why))
  if (later.length === 0) return null
  return (
    <Notice kind={isActive ? 'bad' : 'info'} title={t('agents.release.others')}>
      <ul className="ms-4 list-disc break-words">
        {later.map(({ package: other, range, why }) => (
          <li key={`${other} ${range}`}>{t(why === 'no_release' ? 'agents.release.others.no_release' : 'agents.release.others.not_active', { package: visible(other), range: visible(range) })}</li>
        ))}
      </ul>
    </Notice>
  )
}

/** Who of it may not use a system yet. That stops nobody from activating it, and then its calls are refused. */
function NoAccess({ area, release }: { area: AreaOfMe; release: OneRelease }) {
  const { t, language } = useTexts()
  if (release.missingAccess.length === 0) return null
  const list = new Intl.ListFormat(language)
  return (
    <Notice kind={release.isActive ? 'bad' : 'info'} title={t(release.isActive ? 'agents.release.access.active' : 'agents.release.access')}>
      <ul className="ms-4 list-disc break-words">
        {release.missingAccess.map((one) => (
          <li key={nameOf(one)}>{t('agents.release.access.one', { name: visible(one.title), systems: list.format(one.connections.map(visible)) })}</li>
        ))}
      </ul>
      {!mayGiveAccess(area.roles) ? (
        <p>{t('agents.release.access.ask', { page: t('access.title') })}</p>
      ) : release.isActive ? (
        // to the first of them, and not to the top of a page on which the people stand first
        <Link to={accessPath(area.id, release.missingAccess[0]!)} className="font-medium underline underline-offset-2">
          {t('agents.problem.goAccess')}
        </Link>
      ) : (
        <p>{t('agents.release.access.later', { page: t('access.title') })}</p>
      )}
    </Notice>
  )
}

/** Accounts at business systems that somebody has to connect first, or that lack a right, and what the settings of their connections leave out. That stops nobody from activating it, and then its steps with them fail. */
function NoAccount({ area, release }: { area: AreaOfMe; release: OneRelease }) {
  const { t, language } = useTexts()
  const { missingAccounts = [] } = release
  if (missingAccounts.length === 0) return null
  const list = new Intl.ListFormat(language)
  return (
    <Notice kind={release.isActive ? 'bad' : 'info'} title={t(release.isActive ? 'agents.release.accounts.active' : 'agents.release.accounts')}>
      <ul className="ms-4 list-disc break-words">
        {missingAccounts.flatMap(({ connection, system, state, rights, page, notAllowed = [], madeFor }) => [
          madeFor !== undefined && <li key={`${connection} other`}>{t('agents.release.accounts.other', { connection: visible(connection), system, madeFor: visible(madeFor) })}</li>,
          state !== 'ready' && (
            <li key={connection}>
              <span id={`account-${connection}`}>{inWords(t, ACCOUNT_IS, state, { connection: visible(connection), system })}</span>{' '}
              {isHere({ feature: 'connections' }, area) && (
                <Link to={onePath(area.id, connection, '', `releases/${release.id}`)} aria-describedby={`account-${connection}`} className="font-medium underline underline-offset-2">
                  {t('agents.release.accounts.open')}
                </Link>
              )}
            </li>
          ),
          rights.length > 0 && (
            <li key={`${connection} rights`}>
              {t('agents.release.accounts.rights', { connection: visible(connection), rights: list.format(rights.map(({ right, title }) => `${title[language]} (${right})`)), system })}{' '}
              <a href={page} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2">
                {t('agents.release.accounts.where', { system })}
              </a>
            </li>
          ),
          notAllowed.length > 0 && (
            <li key={`${connection} settings`}>
              <span id={`not-allowed-${connection}`}>{t('agents.release.accounts.notAllowed', { connection: visible(connection), actions: list.format(notAllowed.map(({ title }) => title[language])) })}</span>{' '}
              {isHere({ feature: 'connections' }, area) && (
                <Link to={onePath(area.id, connection)} aria-describedby={`not-allowed-${connection}`} className="font-medium underline underline-offset-2">
                  {t('agents.release.accounts.open')}
                </Link>
              )}
            </li>
          ),
        ])}
      </ul>
    </Notice>
  )
}
const ACCOUNT_IS = { none: 'agents.release.accounts.none', over: 'agents.release.accounts.over', taken_back: 'agents.release.accounts.taken_back' } as const

/** What the area does not allow of its emails and of the people outside whom it asks. It works all the same: then people here are asked, by the usual email. */
function NotAsked({ area, release: { missingAsks: missing } }: { area: AreaOfMe; release: OneRelease }) {
  const { t, language } = useTexts()
  if (missing === null) return null
  const list = new Intl.ListFormat(language)
  if (missing.designs.length > 0 && !missing.hasNoDomain && missing.domains.length + missing.kinds.length === 0) return <NoDesign area={area} designs={missing.designs} />
  return (
    <Notice title={t('agents.release.asks')}>
      {missing.isOff ? (
        <p>{t('agents.release.asks.off')}</p>
      ) : (
        <ul className="ms-4 list-disc break-words">
          {missing.hasNoDomain && <li>{t('agents.release.asks.noDomain')}</li>}
          {missing.domains.length > 0 && <li>{t('agents.release.asks.domains', { domains: list.format(missing.domains.map(visible)) })}</li>}
          {missing.kinds.length > 0 && <li>{t('agents.release.asks.kinds', { kinds: list.format(missing.kinds.map((kind) => t(`outside.kind.${kind}`))) })}</li>}
          {missing.designs.length > 0 && <li>{t('agents.release.designs.names', { count: missing.designs.length, designs: list.format(missing.designs.map(visible)) })}</li>}
        </ul>
      )}
      <p>{t('agents.release.asks.more')}</p>
      {!missing.isOff && maySee({ needs: 'outside_rules.allow_domain' }, area.roles) && (
        <Link to={areaPath(area.id, 'outside')} className="font-medium underline underline-offset-2">
          {t('agents.release.asks.go')}
        </Link>
      )}
    </Notice>
  )
}

/** It may ask as it wants to, and only the look of its emails is another one. */
function NoDesign({ area, designs }: { area: AreaOfMe; designs: readonly string[] }) {
  const { t, language } = useTexts()
  return (
    <Notice title={t('agents.release.designs')}>
      <p className="break-words">{t('agents.release.designs.names', { count: designs.length, designs: new Intl.ListFormat(language).format(designs.map(visible)) })}</p>
      {maySee({ needs: 'mail_designs.get' }, area.roles) && (
        <Link to={areaPath(area.id, 'outside')} className="font-medium underline underline-offset-2">
          {t('agents.release.asks.go')}
        </Link>
      )}
    </Notice>
  )
}

/** Loaded when somebody asks for it: it can be long. */
function Report({ area, release }: { area: string; release: string }) {
  const { t } = useTexts()
  const [isOpen, setOpen] = useState(false)
  return (
    <Section title={t('agents.report')}>
      {isOpen ? <ReportText area={area} release={release} /> : <Button onClick={() => setOpen(true)}>{t('agents.report.show')}</Button>}
    </Section>
  )
}

function ReportText({ area, release }: { area: string; release: string }) {
  const { t } = useTexts()
  const known = useAnswer('releases.report', { params: { area, release } }, { every: 60 * 60_000 })
  return (
    <KnownPart known={known}>
      <pre tabIndex={0} role="group" aria-label={t('agents.report')} className="max-h-[70vh] overflow-auto rounded-lg border bg-paper px-4 py-3 text-label whitespace-pre-wrap">
        {known.data && visible(known.data.markdown)}
      </pre>
    </KnownPart>
  )
}
