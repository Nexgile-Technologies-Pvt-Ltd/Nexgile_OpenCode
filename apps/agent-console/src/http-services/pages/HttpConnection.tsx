/** `areas/<area>/connections/http/<name>` and `connections/new-http`: a system with an HTTP service, where it is and how the Runtime signs in there (docs/agents/sign-ins.md). */
import { useMemo } from 'react'
import { type AreaOfMe, type ConsolePageProps, maySee } from '../../pages/index.ts'
import { useSettings } from '../../settings/pages/state.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { cataloguePath } from '../../systems/address.ts'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { httpPath, mayConnect } from '../address.ts'
import { formOf } from '../form.ts'
import { ConnectionForm } from './ConnectionForm.tsx'
import { ReadPage, SavedPage, Shown } from './SavedPage.tsx'
import { CertificateLine } from './Secret.tsx'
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
  const known = useAnswer('connections.get', { params: { area: area.id, connection: name } })
  const forms = useAnswer('connections.forms', { params: { area: area.id } })
  const form = useMemo(() => forms.data && formOf(forms.data, 'http'), [forms.data])
  return (
    <SavedPage area={area} me={me} name={name} known={known} above={<Back area={area.id} />} list={cataloguePath(area.id)}>
      {(data, now) =>
        data.kind === 'http' && data.from === 'page' ? (
          <KnownPart known={forms} isSecond>
            {form && (
              <ConnectionForm {...now} form={form} held={data}>
                <CertificateLine {...data} />
              </ConnectionForm>
            )}
          </KnownPart>
        ) : (
          <Shown area={area} data={data}>
            <SettingsShown held={data} />
          </Shown>
        )
      }
    </SavedPage>
  )
}

function Readable({ area, name }: { area: AreaOfMe; name: string }) {
  const known = useAnswer('connections.get', { params: { area: area.id, connection: name } })
  return (
    <ReadPage area={area} name={name} known={known} above={<Back area={area.id} />}>
      {(data) => (
        <Shown area={area} data={data}>
          <SettingsShown held={data} />
        </Shown>
      )}
    </ReadPage>
  )
}
