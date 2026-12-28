/** Who works with a connection: the agents and workflows of each package in use, what they do there, and what begins when something happens there. */
import { useAnswer, useTexts } from '../../state/console.tsx'
import type { AreaOfMe } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import type { Connected, PackageUse } from '../state.ts'

export function UsedBy({ area, connection: { name } }: { area: AreaOfMe; connection: Pick<Connected, 'name'> }) {
  const { t } = useTexts()
  const known = useAnswer('connections.uses', { params: { area: area.id, connection: name } })
  return (
    <KnownPart known={known} isSecond>
      {known.data?.packages.length === 0 ? (
        <p>{t('connections.uses.none', { connection: name })}</p>
      ) : (
        <ul className="max-w-3xl space-y-3">
          {known.data?.packages.map((one) => (
            <li key={`${one.package}@${one.version}`}>
              <Used area={area} use={one} />
            </li>
          ))}
        </ul>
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
                    visible(one.title)
                  ) : (
                    <Link to={areaPath(area.id, 'agents', name, one.id)} className="underline underline-offset-2">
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
                          <Link to={areaPath(area.id, 'access')} className="underline underline-offset-2">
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
          {calls.map(({ part, id: call, title: called, asks, undoes }) => (
            <li key={`${part}/${call}`} className="break-words">
              {visible(called)}
              {undoes !== null && <span className="text-secondary"> · {t('connections.uses.undoes', { action: visible(undoes) })}</span>}
              {(asks !== 'never' || (part === 'actions' && undoes === null)) && <span className="text-secondary"> · {t(`connections.actions.asks.${asks}`)}</span>}
            </li>
          ))}
        </Part>
      )}
      {starts.length > 0 && (
        <Part title={t('connections.uses.starts')}>
          {starts.map(({ id: start, title: called }) => (
            <li key={start} className="break-words">
              {visible(called)}
            </li>
          ))}
        </Part>
      )}
    </section>
  )
}

const Part = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <div>
    <h3 className="mb-1 font-semibold">{title}</h3>
    <ul className="list-disc space-y-1 ps-5">{children}</ul>
  </div>
)
