/** The page with the form for a new connection: an empty one, or with the settings of a connection of another area. */
import { type ReactNode, useMemo } from 'react'
import { draftOf, type Form, formOf, type Kind, systemIn } from '../../http-services/form.ts'
import type { EditProps } from '../../http-services/pages/use-edit.tsx'
import { type ConsolePageProps, isHere } from '../../pages/index.ts'
import { useSettings } from '../../settings/pages/state.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useAnswer, useConsole, useTexts, useWayOn } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { cameFrom, onePath } from '../address.ts'
import { kindName } from '../kind-names.ts'
import { kindMore, systemName } from '../kinds.ts'
import { freeName, useTaken } from '../names.ts'
import { About, Choose } from './AddConnection.tsx'
import { FormOf } from './FormOf.tsx'

type Shared = Pick<ConsolePageProps, 'area' | 'me'>
const AGENT = { path: 'connections/a2a', load: async () => (await import('../../other-agents/pages/OtherAgents.tsx')).OtherAgents }

/** What every form for a new one gets. */
export function useNew({ area, me }: Shared): Omit<EditProps, 'form' | 'start'> & Required<Pick<EditProps, 'taken'>> {
  const { address } = useConsole()
  const leadOn = useWayOn()
  const { known, settings, proposals } = useSettings(area, me, () => {})
  const taken = useTaken(area.id, settings)
  return { area, me, held: null, name: null, settings, taken, proposals, at: known.at, refresh: () => void known.refresh(), onSaved: (name) => leadOn(onePath(area.id, name, '', cameFrom(area.id, address.query())?.back)) }
}

interface OfKindProps extends Shared {
  kind: string
  /** Of a ready system, with the name that people call it. */
  app: { id: string; name: string } | null
  /** The name that a release has for it. */
  wanted?: string | null
  above: ReactNode
}

export function OfKind({ area, me, kind, app, wanted = null, above }: OfKindProps) {
  const { t } = useTexts()
  const shared = useNew({ area, me })
  const forms = useAnswer('connections.forms', { params: { area: area.id } })
  const form = useMemo(() => forms.data && formOf(forms.data, kind as Kind), [forms.data, kind])
  // an address that somebody has written by hand, or that is older than this Runtime
  if (forms.data && (!form || (kind === 'app' && !app))) return <Choose area={area} above={above} />
  const more = app ? null : kind === 'http' ? 'connect.new.about' : kindMore(kind)
  return (
    <Page title={kind === 'http' ? t('connect.new') : t('connect.new.of', { kind: app?.name ?? kindName(t, kind) })} of={t('connections.title')} above={above} known={forms}>
      {more && <About>{t(more)}</About>}
      {form && <FormOf {...shared} form={form} app={app?.id ?? null} {...((kind !== 'http' || wanted !== null) && { proposed: freeName(wanted ?? kind, shared.taken) })} />}
    </Page>
  )
}

/** The settings of a connection of another area, in the form for a new one. Its secret stays where it is. */
export function Copied({ area, me, from, above }: Shared & { from: string; above: ReactNode }) {
  const { t } = useTexts()
  const shared = useNew({ area, me })
  const [source = '', name = ''] = from.split('/')
  const forms = useAnswer('connections.forms', { params: { area: area.id } })
  const theirs = useAnswer('connections.get', { params: { area: source, connection: name } })
  const areas = useAnswer('me.get', undefined)
  const listed = useAnswer('connections.list', { params: { area: source } }).data?.connections.find((one) => one.name === name)
  const { kind = '', settings = NOTHING } = theirs.data ?? {}
  const system = systemIn(kind, settings)
  const form = useMemo((): Form | null | undefined => forms.data && formOf(forms.data, kind as Kind, system), [forms.data, kind, system])
  const free = freeName(name, shared.taken)
  // what the other area says a moment later does not change what somebody writes here
  const start = useMemo(() => (form ? { name: free, draft: draftOf(form, settings, false) } : undefined), [form, free, theirs.data?.change])
  const said = (
    <div className="mb-4 max-w-4xl">
      <Notice>{t('connect.copied', { name: visible(name), area: visible(areas.data?.areas.find(({ id }) => id === source)?.name ?? source) })}</Notice>
    </div>
  )
  if (kind === 'a2a' && isHere({ feature: 'a2a' }, area)) return <OpenPage page={AGENT} area={area} me={me} rest={['new-a2a']} copied={{ name: free, settings, said }} />
  return (
    <Page title={kind === '' ? t('connect.add') : t('connect.new.of', { kind: listed ? systemName(t, listed) : kindName(t, kind) })} of={t('connections.title')} above={above} known={theirs.data ? forms : theirs}>
      {theirs.data && forms.data && !form && <Notice>{t('connect.copied.not')}</Notice>}
      {start && said}
      {form && start && <FormOf {...shared} form={form} app={kind === 'app' ? String(settings.app) : null} start={start} />}
    </Page>
  )
}
const NOTHING: Readonly<Record<string, unknown>> = {}
