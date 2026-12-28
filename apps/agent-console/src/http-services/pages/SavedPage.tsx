/**
 * The page of one connection that is saved, whatever its kind: what waits for a second administrator, the button that removes it, who works with it,
 * and who has changed what. What stands between, each kind draws itself. The pages for a service over HTTP and for an agent of another platform
 * (`../../other-agents`) both use it.
 */
import { type ReactNode, useEffect, useState } from 'react'
import { type AreaOfMe, type ConsolePageProps, maySee } from '../../pages/index.ts'
import { GoBack, waitsId } from '../../settings/pages/SettingButtons.tsx'
import { useSettings } from '../../settings/pages/state.ts'
import { areaPath } from '../../state/address.ts'
import { type Shown as Asked, useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { History } from '../../systems/pages/History.tsx'
import { UsedBy } from '../../systems/pages/UsedBy.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { CertificateLine, Kept } from './Secret.tsx'
import type { EditProps, Held } from './use-edit.tsx'

interface ReadPageProps extends Pick<ConsolePageProps, 'area'> {
  name: string
  known: Asked<Held>
  /** The way back to the list, above the heading. */
  above: ReactNode
}
interface SavedPageProps extends ReadPageProps, Pick<ConsolePageProps, 'me'> {
  /** The list in which it stood, for whoever has removed it. */
  list: string
  /** `now`: what the form needs to know about the settings of the area. */
  children(data: Held, now: Pick<EditProps, 'area' | 'me' | 'name' | 'settings' | 'proposals' | 'at' | 'refresh' | 'onSaved'>): ReactNode
}

/** For whoever may change it. */
export function SavedPage({ area, me, name, known, above, list, children }: SavedPageProps) {
  const { t } = useTexts()
  const { address } = useConsole()
  const { known: all, settings, proposals, shared, mayChange } = useSettings(area, me, () => void known.refresh())
  const setting = settings.find((one) => one.name === `connections.${name}`)
  const waits = proposals.find((one) => one.name === `connections.${name}`)
  // somebody has made it anew under a name that led elsewhere before, so there is none until a second person agrees
  const isAwaited = known.error?.status === 404 && waits !== undefined
  const { data } = known
  // no answer came, or another one than expected: the dialog stays until it knows what holds, also when the connection is gone by then
  const [hasPressed, setPressed] = useState(false)
  // what the page knows about the setting comes a moment before or after the connection itself
  const change = setting?.change?.number ?? null
  useEffect(() => {
    if (data && data.from === 'page' && change !== null && change !== data.change) void known.refresh()
  }, [change])
  return (
    <Page
      title={visible(name)}
      of={t('connections.title')}
      above={above}
      known={isAwaited ? undefined : known}
      actions={
        setting && mayChange && ((data?.from === 'page' && setting.value !== null) || hasPressed) && (
          <GoBack
            {...shared}
            refresh={() => {
              setPressed(true)
              shared.refresh()
            }}
            setting={setting}
            to={0}
            words={{ label: t('connect.remove'), title: t('connect.remove.title', { name: visible(name) }), confirm: t('connect.remove.now'), more: <Losing area={area.id} name={name} />, said: t('connect.removed', { name: visible(name) }) }}
            onDone={() => {
              void all.refresh()
              address.go(list)
            }}
          />
        )
      }
    >
      {waits && (
        <div id={waitsId(`connections.${name}`)} className="mb-4 max-w-4xl">
          <Notice title={t('changes.waits')}>
            {data?.parts.length !== 0 && <p>{t('connect.waits.secret')}</p>}
            <Link to={areaPath(area.id, 'changes')} className="underline underline-offset-2">
              {t('connect.waits.look')}
            </Link>
          </Notice>
        </div>
      )}
      {data && (
        <div className="space-y-4">
          {children(data, { area, me, name, settings, proposals, at: all.at, refresh: shared.refresh, onSaved: () => shared.refresh() })}
          <More area={area} name={name} timeZone={data.timeZone} />
        </div>
      )}
    </Page>
  )
}

/** For everybody else who may read it. */
export function ReadPage({ area, name, known, above, children }: ReadPageProps & { children(data: Held): ReactNode }) {
  const { t } = useTexts()
  return (
    <Page title={visible(name)} of={t('connections.title')} above={above} known={known}>
      {known.data && (
        <div className="space-y-4">
          {children(known.data)}
          <More area={area} name={name} timeZone={known.data.timeZone} />
        </div>
      )}
    </Page>
  )
}

/** What the settings say, without a field. `children`: the settings themselves. */
export function Shown({ area, data, children }: { area: AreaOfMe; data: Held; children: ReactNode }) {
  const { t } = useTexts()
  const isOfFile = data.from === 'file'
  const isAdministrator = maySee({ needs: 'connections.save' }, area.roles)
  return (
    <div className="max-w-4xl space-y-4">
      <Notice>{t(isOfFile ? 'connect.closed.file' : isAdministrator ? 'connect.closed.off' : 'connect.closed')}</Notice>
      {children}
      {data.secret !== 'none' && (
        <section className="space-y-3 rounded-lg border bg-paper p-4" aria-labelledby="secret">
          <h2 id="secret" className="text-title">
            {t('connect.secret')}
          </h2>
          {data.secret === 'kept' ? <Kept parts={data.parts} replace={null} /> : <p>{t(data.secret === 'missing' ? 'connect.secret.missing' : 'connect.secret.elsewhere')}</p>}
          <CertificateLine {...data} />
        </section>
      )}
    </div>
  )
}

/** Who works with it, and who has changed what. */
function More({ area, name, timeZone }: { area: AreaOfMe; name: string; timeZone: string }) {
  const { t } = useTexts()
  const maySeeChanges = maySee({ needs: 'settings.changes' }, area.roles) && (area.features?.includes('settings') ?? false)
  return (
    <div className="max-w-4xl space-y-6 pt-2">
      <section>
        <h2 className="mb-2 text-title">{t('connections.tab.uses')}</h2>
        <UsedBy area={area} connection={{ name }} />
      </section>
      <section>
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4">
          <h2 className="text-title">{t('connect.changes')}</h2>
          {maySeeChanges && (
            <Link to={`${areaPath(area.id, 'changes')}?${new URLSearchParams({ name: `connections.${name}` })}`} className="inline-flex min-h-8 items-center text-label underline underline-offset-2 pointer-coarse:min-h-11">
              {t('connect.changes.all')}
            </Link>
          )}
        </div>
        <History area={area.id} connection={name} timeZone={timeZone} />
      </section>
    </div>
  )
}

/** Which agents and workflows can no longer work, before somebody removes it. */
function Losing({ area, name }: { area: string; name: string }) {
  const { t, language } = useTexts()
  const known = useAnswer('connections.uses', { params: { area, connection: name } })
  const titles = (known.data?.packages ?? []).filter(({ isActive }) => isActive).map(({ title }) => visible(title))
  return (
    <KnownPart known={known} isSecond>
      <p className="text-label wrap-anywhere">
        {titles.length === 0 ? t('connect.remove.unused') : t('connect.remove.used', { packages: new Intl.ListFormat(language).format(titles), count: titles.length })} {t('connect.remove.secret')}
      </p>
    </KnownPart>
  )
}
