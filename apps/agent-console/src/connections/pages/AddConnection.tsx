/**
 * `connections/new-connection`: what agents should work with, and then the form for it. `?kind=servicenow` is the form of one kind, `?kind=app&app=todoist` that of
 * a ready system, and `?from=finance-tests/shop` a copy of a connection of another area, without its secret.
 */
import { SUMMARIES } from '@nexgile/agent-connectors/catalogue'
import { type ReactNode, useMemo } from 'react'
import type { TextKey } from '../../i18n/index.ts'
import { databasePath } from '../../databases/address.ts'
import { DatabaseForm } from '../../databases/pages/DatabaseForm.tsx'
import { NewDatabase } from '../../databases/pages/NewDatabase.tsx'
import { mayConnect } from '../../http-services/address.ts'
import { draftOf, type Form, formOf, type Kind } from '../../http-services/form.ts'
import { ConnectionForm } from '../../http-services/pages/ConnectionForm.tsx'
import type { EditProps } from '../../http-services/pages/use-edit.tsx'
import { newServerPath } from '../../mcp/address.ts'
import { agentPath } from '../../other-agents/address.ts'
import { OtherAgents } from '../../other-agents/pages/OtherAgents.tsx'
import { type AreaOfMe, type ConsolePageProps, isHere, maySee } from '../../pages/index.ts'
import { useSettings } from '../../settings/pages/state.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { cataloguePath } from '../../systems/address.ts'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { addPath, connectionsPath, onePath } from '../address.ts'
import { kindName } from '../kinds.ts'
import { AppForm } from './AppForm.tsx'

type Shared = Pick<ConsolePageProps, 'area' | 'me'>

export function AddConnection({ area, me, rest: [part] }: ConsolePageProps) {
  const { address } = useConsole()
  usePlace()
  const query = address.query()
  const from = query.get('from')
  const above = <BackToAll area={area.id} />
  if (!mayConnect(area)) return <Closed area={area} above={above} />
  if (from !== null) return <Copied key={from} from={from} {...{ area, me, above }} />
  if (part === 'new-database') return <NewDatabase {...{ area, me, above }} />
  const kind = part === 'new-http' ? 'http' : query.get('kind')
  return kind === null ? <Choose area={area} above={above} /> : <OfKind key={`${kind} ${query.get('app')}`} kind={kind} app={query.get('app')} {...{ area, me, above }} />
}

export function BackToAll({ area, find }: { area: string; find?: string }) {
  const { t } = useTexts()
  return (
    <Link to={connectionsPath(area, find)} className="mb-2 inline-flex min-h-8 items-center gap-1 text-label text-secondary underline-offset-2 hover:underline pointer-coarse:min-h-11">
      <span aria-hidden>←</span> {t('connect.back')}
    </Link>
  )
}

function Closed({ area, above }: { area: AreaOfMe; above: ReactNode }) {
  const { t } = useTexts()
  return (
    <Page title={t('connect.add')} of={t('connections.title')} above={above}>
      <Notice>{t(maySee({ needs: 'connections.save' }, area.roles) ? 'connect.closed.off' : 'connect.closed')}</Notice>
    </Page>
  )
}

const About = ({ children }: { children: ReactNode }) => <p className="-mt-3 mb-4 max-w-prose text-secondary sm:-mt-5">{children}</p>

/** What people look for first stands first. A kind that this page does not know yet comes behind them, with the name that the settings have for it. */
const IN_ORDER = ['app', 'http', 'sql', 'mcp', 'a2a', 'servicenow', 'sharepoint', 'worker']
const MORE: Readonly<Record<string, TextKey>> = {
  app: 'connect.add.app.more', http: 'connect.add.http.more', sql: 'connect.add.sql.more', mcp: 'connect.add.mcp.more', a2a: 'connect.add.a2a.more', servicenow: 'connect.add.servicenow.more', sharepoint: 'connect.add.sharepoint.more', worker: 'connect.add.worker.more',
}

function Choose({ area, above }: { area: AreaOfMe; above: ReactNode }) {
  const { t } = useTexts()
  const forms = useAnswer('connections.forms', { params: { area: area.id } })
  const known = new Set<string>(forms.data?.forms.map(({ kind }) => kind))
  // these have pages of their own, each behind a switch of its own
  const isOff = (kind: string): boolean => (kind === 'mcp' || kind === 'a2a') && !isHere({ feature: kind }, area)
  const kinds = [...IN_ORDER.filter((kind) => known.has(kind) || kind === 'a2a'), ...[...known].filter((kind) => !IN_ORDER.includes(kind))].filter((kind) => !isOff(kind))
  const pathOf = (kind: string): string =>
    kind === 'app' ? cataloguePath(area.id) : kind === 'sql' ? databasePath(area.id, null) : kind === 'mcp' ? newServerPath(area.id) : kind === 'a2a' ? agentPath(area.id, null) : addPath(area.id, { kind })
  return (
    <Page title={t('connect.add')} of={t('connections.title')} above={above} known={forms}>
      <About>{t('connect.add.what')}</About>
      <ul className="grid max-w-5xl grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-3">
        {kinds.map((kind) => (
          <li key={kind} className="relative rounded-xl border bg-paper px-4 py-3 hover:bg-fill-hover has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2">
            <Link to={pathOf(kind)} className="font-semibold break-words after:absolute after:inset-0 focus-visible:outline-none">
              {kind === 'app' ? t('connect.add.app') : kindName(t, kind)}
            </Link>
            {Object.hasOwn(MORE, kind) && <p className="mt-1 text-label text-secondary">{t(MORE[kind]!)}</p>}
          </li>
        ))}
      </ul>
    </Page>
  )
}

/** What every form for a new one gets. */
function useNew({ area, me }: Shared): Omit<EditProps, 'form' | 'start'> {
  const { address } = useConsole()
  const { known, settings, proposals } = useSettings(area, me, () => {})
  return { area, me, held: null, name: null, settings, proposals, at: known.at, refresh: () => void known.refresh(), onSaved: (name) => address.go(onePath(area.id, name)) }
}

function OfKind({ area, me, kind, app, above }: Shared & { kind: string; app: string | null; above: ReactNode }) {
  const { t } = useTexts()
  const shared = useNew({ area, me })
  const forms = useAnswer('connections.forms', { params: { area: area.id } })
  const form = useMemo(() => forms.data && formOf(forms.data, kind as Kind), [forms.data, kind])
  const system = SUMMARIES.find(({ id }) => id === app)
  // an address that somebody has written by hand, or that is older than this Runtime
  if (forms.data && (!form || (kind === 'app' && !system))) return <Choose area={area} above={above} />
  return (
    <Page title={kind === 'http' ? t('connect.new') : t('connect.new.of', { kind: system ? system.name : kindName(t, kind) })} of={t('connections.title')} above={above} known={forms}>
      {kind === 'http' ? <About>{t('connect.new.about')}</About> : Object.hasOwn(MORE, kind) && kind !== 'app' && <About>{t(MORE[kind]!)}</About>}
      {form && (system ? <AppForm {...shared} form={form} app={system.id} /> : <ConnectionForm {...shared} form={form} kind={form.kind} proposed={kind === 'http' ? '' : kind} />)}
    </Page>
  )
}

/** The settings of a connection of another area, in the form for a new one. Its secret stays where it is. */
function Copied({ area, me, from, above }: Shared & { from: string; above: ReactNode }) {
  const { t } = useTexts()
  const shared = useNew({ area, me })
  const [source = '', name = ''] = from.split('/')
  const forms = useAnswer('connections.forms', { params: { area: area.id } })
  const theirs = useAnswer('connections.get', { params: { area: source, connection: name } })
  const areas = useAnswer('me.get', undefined)
  const { kind = '', settings = NOTHING } = theirs.data ?? {}
  const system = kind === 'sql' ? String(settings.system) : null
  const form = useMemo((): Form | null | undefined => forms.data && formOf(forms.data, kind as Kind, system), [forms.data, kind, system])
  // what the other area says a moment later does not change what somebody writes here
  const start = useMemo(() => (form ? { name, draft: draftOf(form, settings, false) } : undefined), [form, name, theirs.data?.change])
  const said = (
    <div className="mb-4 max-w-4xl">
      <Notice>{t('connect.copied', { name: visible(name), area: visible(areas.data?.areas.find(({ id }) => id === source)?.name ?? source) })}</Notice>
    </div>
  )
  if (kind === 'a2a' && isHere({ feature: 'a2a' }, area)) return <OtherAgents area={area} me={me} rest={['new-a2a']} copied={{ name, settings, said }} />
  const title = kind === '' ? t('connect.add') : t('connect.new.of', { kind: form?.system?.title ?? (SUMMARIES.find(({ id }) => id === settings.app)?.name || kindName(t, kind)) })
  return (
    <Page title={title} of={t('connections.title')} above={above} known={theirs.data ? forms : theirs}>
      {theirs.data && !form && <Notice>{t('connect.copied.not')}</Notice>}
      {start && said}
      {form && start && (form.system ? <DatabaseForm {...shared} form={{ ...form, system: form.system }} start={start} /> : kind === 'app' ? <AppForm {...shared} form={form} app={String(settings.app)} start={start} /> : <ConnectionForm {...shared} form={form} kind={form.kind} start={start} />)}
    </Page>
  )
}
const NOTHING: Readonly<Record<string, unknown>> = {}
