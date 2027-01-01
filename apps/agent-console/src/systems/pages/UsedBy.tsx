/** Who works with a connection: the agents and workflows of each package in use, what they do there, what begins when something happens there, and the runs that wait until it works again. */
import { useAnswer, useTexts } from '../../state/console.tsx'
import type { AreaOfMe } from '../../pages/index.ts'
import { accessPath } from '../../identities/address.ts'
import { areaPath } from '../../state/address.ts'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { momentIn } from '../../ui/time.ts'
import { withLateTexts } from '../../i18n/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import type { Connected, PackageUse } from '../state.ts'

/** Only where agents ask several sources is there one. */
const ON_THE_MAP = { path: 'connections/on-the-map', load: async () => (await withLateTexts(import('./OnTheMap.tsx'), 'connections.map')).OnTheMap }

export function UsedBy({ area, connection: { name }, timeZone }: { area: AreaOfMe; connection: Pick<Connected, 'name'>; timeZone: string | undefined }) {
  const { t, language } = useTexts()
  const known = useAnswer('connections.uses', { params: { area: area.id, connection: name } })
  return (
    <KnownPart known={known} isSecond>
      {(known.data?.map.length ?? 0) > 0 && <OpenPage page={ON_THE_MAP} entries={known.data!.map} />}
      {(known.data?.bases.length ?? 0) > 0 && (
        <section aria-labelledby="used-by-bases" className="mb-3 max-w-3xl rounded-lg border bg-paper px-4 py-4 text-label">
          <h2 id="used-by-bases" className="mb-1 text-label-lg font-semibold">
            {t('connections.uses.bases')}
          </h2>
          <ul className="list-disc space-y-1 ps-5">
            {known.data!.bases.map(({ id, title }) => (
              <li key={id} className="break-words">
                <Link to={areaPath(area.id, 'knowledge-bases', id, 'sources')} className="underline underline-offset-2">
                  {visible(title)}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {known.data?.index && (
        <p className="mb-3 max-w-3xl rounded-lg border bg-paper px-4 py-4 text-label wrap-anywhere">
          {t('connections.uses.index')}{' '}
          <Link to={areaPath(area.id, 'knowledge-bases', known.data.index.id)} className="underline underline-offset-2">
            {visible(known.data.index.title)}
          </Link>
        </p>
      )}
      {(known.data?.schedules.length ?? 0) > 0 && (
        <section aria-labelledby="used-by-schedules" className="mb-3 max-w-3xl rounded-lg border bg-paper px-4 py-4 text-label">
          <h2 id="used-by-schedules" className="mb-1 text-label-lg font-semibold">
            {t('connections.uses.schedules')}
          </h2>
          <ul className="list-disc space-y-1 ps-5">
            {known.data!.schedules.map(({ id, title }) => (
              <li key={id} className="break-words">
                <Link to={`${areaPath(area.id, 'starts', 'clock')}?${new URLSearchParams({ open: id }).toString()}`} className="underline underline-offset-2">
                  {visible(title)}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {known.data?.packages.length === 0 ? (
        known.data.bases.length === 0 && known.data.schedules.length === 0 && !known.data.index && <p>{t('connections.uses.none', { connection: name })}</p>
      ) : (
        <ul className="max-w-3xl space-y-3">
          {known.data?.packages.map((one) => (
            <li key={`${one.package}@${one.version}`}>
              <Used area={area} use={one} />
            </li>
          ))}
        </ul>
      )}
      {(known.data?.runs.length ?? 0) > 0 && (
        <section aria-labelledby="waiting-runs" className="mt-3 max-w-3xl rounded-lg border bg-paper px-4 py-4 text-label">
          <h3 id="waiting-runs" className="mb-1 text-label-lg font-semibold">
            {t('connections.uses.runs')}
          </h3>
          <ul className="list-disc space-y-1 ps-5">
            {known.data!.runs.map(({ id, workflow, workflowTitle, since }) => (
              <li key={id} className="break-words">
                <Link to={areaPath(area.id, 'runs', id)} className="underline underline-offset-2">
                  {visible(workflowTitle ?? workflow)}
                </Link>{' '}
                <span className="text-secondary">{t('connections.uses.runs.since', { at: momentIn(language, Date.parse(since), timeZone) })}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </KnownPart>
  )
}

const KINDS = ['agent', 'workflow'] as const

function Used({ area, use: { package: name, title, version, isActive, who, calls, starts } }: { area: AreaOfMe; use: PackageUse }) {
  const { t } = useTexts()
  const id = `used-${name}-${version}`
  return (
    <section aria-labelledby={id} className="space-y-3 rounded-lg border bg-paper px-4 py-4 text-label">
      <div>
        <h2 id={id} className="text-label-lg font-semibold break-words">
          {visible(title)} <span className="font-normal text-secondary">{version}</span>
        </h2>
        {!isActive && <p className="text-secondary">{t('connections.uses.before')}</p>}
      </div>
      {KINDS.map((kind) => {
        const some = who.filter((one) => one.kind === kind)
        return (
          some.length > 0 && (
            <Part key={kind} title={t(`connections.uses.who.${kind}s`)}>
              {some.map((one) => (
                <li key={one.id} className="break-words">
                  {kind === 'workflow' ? (
                    <span id={`${id}-${kind}-${one.id}`}>{visible(one.title)}</span>
                  ) : (
                    <Link id={`${id}-${kind}-${one.id}`} to={areaPath(area.id, 'agents', name, one.id)} className="underline underline-offset-2">
                      {visible(one.title)}
                    </Link>
                  )}
                  {!one.hasAccess && (
                    <span className="font-medium text-destructive">
                      {' – '}
                      {t('connections.uses.noAccess')}
                      {area.roles.includes('administrator') && (
                        <>
                          {' · '}
                          <Link to={accessPath(area.id, { kind, package: name, id: one.id })} aria-describedby={`${id}-${kind}-${one.id}`} className="underline underline-offset-2">
                            {t('connections.uses.giveAccess')}
                          </Link>
                        </>
                      )}
                    </span>
                  )}
                </li>
              ))}
            </Part>
          )
        )
      })}
      {calls.length > 0 && (
        <Part title={t('connections.uses.calls')}>
          {calls.map(({ part, id: call, title: called, asks, undoes, isAllowed }) => (
            <li key={`${part}/${call}`} className="break-words">
              {visible(called)}
              {undoes !== null && <span className="text-secondary"> · {t('connections.uses.undoes', { action: visible(undoes) })}</span>}
              {(asks !== 'never' || (part === 'actions' && undoes === null)) && <span className="text-secondary"> · {t(`connections.actions.asks.${asks}`)}</span>}
              {!isAllowed && <NotAllowed />}
            </li>
          ))}
        </Part>
      )}
      {starts.length > 0 && (
        <Part title={t('connections.uses.starts')}>
          {starts.map(({ id: start, title: called, isAllowed }) => (
            <li key={start} className="break-words">
              {visible(called)}
              {!isAllowed && <NotAllowed />}
            </li>
          ))}
        </Part>
      )}
    </section>
  )
}

/** The settings of the connection leave it out, so it fails until somebody ticks it. */
function NotAllowed() {
  const { t } = useTexts()
  return (
    <span className="font-medium text-destructive">
      {' – '}
      {t('connections.uses.notAllowed')}
    </span>
  )
}

const Part = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <div>
    <h3 className="mb-1 font-semibold">{title}</h3>
    <ul className="list-disc space-y-1 ps-5">{children}</ul>
  </div>
)
