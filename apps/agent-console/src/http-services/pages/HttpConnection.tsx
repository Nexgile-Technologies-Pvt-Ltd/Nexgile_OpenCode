/** `areas/<area>/connections/http/<name>` and `connections/new-http`: a system with an HTTP service, where it is and how the Runtime signs in there (docs/agents/sign-ins.md). */
import { useEffect, useMemo, useState } from 'react'
import { type AreaOfMe, type ConsolePageProps, maySee } from '../../pages/index.ts'
import { GoBack, waitsId } from '../../settings/pages/SettingButtons.tsx'
import { useSettings } from '../../settings/pages/state.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { areaPath } from '../../state/address.ts'
import { cataloguePath } from '../../systems/address.ts'
import { History } from '../../systems/pages/History.tsx'
import { UsedBy } from '../../systems/pages/UsedBy.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { httpPath, mayConnect } from '../address.ts'
import { formOf } from '../form.ts'
import { ConnectionForm, type ConnectionFormProps } from './ConnectionForm.tsx'
import { CertificateLine, Kept } from './Secret.tsx'
import { SettingsShown } from './Settings.tsx'

type Shared = Pick<ConsolePageProps, 'area' | 'me'>

export function HttpConnection({ area, me, rest: [part, given] }: ConsolePageProps) {
  const name = part === 'http' ? (given ?? null) : null
  const rest = { area, me }
  if (name !== null) return mayConnect(area) ? <Changeable key={name} name={name} {...rest} /> : <Readable key={name} name={name} area={area} />
  return mayConnect(area) ? <NewOne {...rest} /> : <Closed area={area} />
}

function Back({ area }: { area: string }) {
  const { t } = useTexts()
  return (
    <Link to={cataloguePath(area)} className="mb-2 inline-flex min-h-8 items-center text-label underline underline-offset-2 pointer-coarse:min-h-11">
      {t('connect.back')}
    </Link>
  )
}

function Closed({ area }: { area: AreaOfMe }) {
  const { t } = useTexts()
  return (
    <Page title={t('connect.new')} of={t('connections.title')} above={<Back area={area.id} />}>
      <Notice>{t(maySee({ needs: 'connections.save' }, area.roles) ? 'connect.closed.off' : 'connect.closed')}</Notice>
    </Page>
  )
}

function NewOne({ area, me }: Shared) {
  const { t } = useTexts()
  const { address } = useConsole()
  const forms = useAnswer('connections.forms', { params: { area: area.id } })
  const form = useMemo(() => forms.data && formOf(forms.data, 'http'), [forms.data])
  const { known, settings, proposals } = useSettings(area, me, () => {})
  return (
    <Page title={t('connect.new')} of={t('connections.title')} above={<Back area={area.id} />} known={forms}>
      <p className="-mt-3 mb-4 max-w-prose text-secondary sm:-mt-5">{t('connect.new.about')}</p>
      {form && <ConnectionForm area={area} me={me} form={form} held={null} name={null} settings={settings} proposals={proposals} at={known.at} refresh={() => void known.refresh()} onSaved={(name) => address.go(httpPath(area.id, name))} />}
    </Page>
  )
}

function Changeable({ area, me, name }: Shared & { name: string }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const params = { area: area.id, connection: name }
  const known = useAnswer('connections.get', { params })
  const forms = useAnswer('connections.forms', { params: { area: area.id } })
  const form = useMemo(() => forms.data && formOf(forms.data, 'http'), [forms.data])
  const { known: all, settings, proposals, shared, mayChange } = useSettings(area, me, () => void known.refresh())
  const setting = settings.find((one) => one.name === `connections.${name}`)
  const waits = proposals.find((one) => one.name === `connections.${name}`)
  // somebody has made it anew under a name that led elsewhere before, so there is none until a second person agrees
  const isAwaited = known.error?.status === 404 && waits !== undefined
  const { data } = known
  const isHttp = data?.kind === 'http'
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
      above={<Back area={area.id} />}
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
              address.go(cataloguePath(area.id))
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
          {isHttp && data.from === 'page' ? (
            <KnownPart known={forms} isSecond>
              {form && (
                <ConnectionForm area={area} me={me} form={form} held={data} name={name} settings={settings} proposals={proposals} at={all.at} refresh={shared.refresh} onSaved={() => shared.refresh()}>
                  <CertificateLine {...data} />
                </ConnectionForm>
              )}
            </KnownPart>
          ) : (
            <Shown area={area} data={data} />
          )}
          <More area={area} name={name} timeZone={data.timeZone} />
        </div>
      )}
    </Page>
  )
}

function Readable({ area, name }: { area: AreaOfMe; name: string }) {
  const { t } = useTexts()
  const known = useAnswer('connections.get', { params: { area: area.id, connection: name } })
  return (
    <Page title={visible(name)} of={t('connections.title')} above={<Back area={area.id} />} known={known}>
      {known.data && (
        <div className="space-y-4">
          <Shown area={area} data={known.data} />
          <More area={area} name={name} timeZone={known.data.timeZone} />
        </div>
      )}
    </Page>
  )
}

function Shown({ area, data }: { area: AreaOfMe; data: ConnectionFormProps['held'] & object }) {
  const { t } = useTexts()
  const isOfFile = data.from === 'file'
  const isAdministrator = maySee({ needs: 'connections.save' }, area.roles)
  return (
    <div className="max-w-4xl space-y-4">
      <Notice>{t(isOfFile ? 'connect.closed.file' : isAdministrator ? 'connect.closed.off' : 'connect.closed')}</Notice>
      <SettingsShown held={data} />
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
