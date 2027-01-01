/** The connections of the area to MCP servers. The address of the page has the search in it. */
import { lookedFor } from '@nexgile/agent-spec/signs'
import { type ReactNode, useMemo } from 'react'
import { SettingsOff } from '../../new-parts/SettingsOff.tsx'
import { maySee, type AreaOfMe } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { type Shown, useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { ListField, ListForm, useIsLong } from '../../ui/ListForm.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { newServerPath, serverPath, serversPath } from '../address.ts'
import type { Connection, Servers } from '../words.ts'

const COLUMNS = 'md:grid md:grid-cols-[minmax(0,5fr)_minmax(0,3fr)_minmax(0,4fr)] md:gap-x-4'
/** More than these do not stand on one screen, so there is a search for them. */
const FEW = 10

/** `above`: the way to the other lists of this page. */
export function ServerList({ area, known, above }: { area: AreaOfMe; known: Shown<Servers>; above?: ReactNode }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const all = known.data?.connections ?? NONE
  const search = address.query().get('search')?.trim() ?? ''
  const names = useMemo(() => new Map(known.data?.servers.map(({ id, name }) => [id, name])), [known.data])
  const found = useMemo(() => all.filter((one) => [one.name, one.address, names.get(one.server ?? '')].some((text) => lookedFor(text ?? '').includes(lookedFor(search)))), [all, names, search])
  const isLong = useIsLong(search !== '' || all.length > FEW)
  const mayAdd = known.data?.canSave === true && maySee({ needs: 'mcp_servers.save' }, area.roles)
  const nothing = t(all.length === 0 ? 'mcp.none' : 'mcp.nothing')
  return (
    <Page title={t('connections.servers')} above={above} known={known} actions={mayAdd && <LinkButton look="main" to={newServerPath(area.id)}>{t('mcp.add')}</LinkButton>}>
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('mcp.what')}</p>
      <div className="max-w-6xl space-y-4">
        {known.data?.canSave === false && maySee({ needs: 'mcp_servers.save' }, area.roles) && <Notice><SettingsOff area={area} says="mcp.onlyFile" /></Notice>}
        {area.features?.includes('settings') && maySee({ needs: 'settings.list' }, area.roles) && <Waiting area={area.id} />}
        {isLong && (
          <ListForm values={{ search }} from="" found={known.data ? { count: found.length, hasMore: false, nothing } : null} send={t('runs.list.find')} onSend={({ search: next = '' }) => address.go(serversPath(area.id, next))} className="max-w-3xl">
            <ListField label={t('mcp.search')} className="min-w-0 flex-1 basis-64">
              <input name="search" type="search" maxLength={200} defaultValue={search} className={FIELD} />
            </ListField>
          </ListForm>
        )}
        {found.length === 0 ? (
          <Notice>{nothing}</Notice>
        ) : (
          <section aria-label={t('connections.servers')} className="min-w-0 rounded-lg border bg-paper">
            <div aria-hidden className={`hidden border-b border-subtle px-4 py-2 text-label text-secondary ${COLUMNS}`}>
              <span>{t('mcp.server')}</span>
              <span>{t('mcp.signIn')}</span>
              <span>{t('mcp.allowed')}</span>
            </div>
            <ul className="divide-y divide-subtle">
              {found.map((one) => (
                <Row key={one.name} area={area.id} connection={one} called={names.get(one.server ?? '') ?? null} />
              ))}
            </ul>
          </section>
        )}
      </div>
    </Page>
  )
}
const NONE: readonly never[] = []

function Row({ area, connection: { name, address, way, header, allow, needsSecret, pausedAt, from, test }, called }: { area: string; connection: Connection; called: string | null }) {
  const { t } = useTexts()
  return (
    <li className={`px-4 py-3 ${COLUMNS}`}>
      <div className="min-w-0">
        <h2 className="font-semibold wrap-anywhere">
          <Link to={serverPath(area, name)} className="underline-offset-2 hover:underline">
            {visible(name)}
          </Link>
          {called && <span className="ms-2 text-label font-normal text-secondary">{called}</span>}
        </h2>
        <p dir="ltr" className="text-label text-secondary wrap-anywhere">
          {visible(address)}
        </p>
      </div>
      <p className="min-w-0 text-label-sm wrap-anywhere">
        <span className="sr-only">{t('mcp.signIn')}: </span>
        {t(`mcp.way.${way}`)}
        {header !== null && ` “${visible(header)}”`}
      </p>
      <div className="min-w-0 text-label-sm">
        <p>
          <span className="sr-only">{t('mcp.allowed')}: </span>
          {allow === null ? t('mcp.allowed.all') : t('mcp.allowed.some', { tools: allow.tools.length, texts: allow.texts.length, prompts: allow.prompts.length })}
        </p>
        <Marks {...{ needsSecret, pausedAt, from, test }} />
      </div>
    </li>
  )
}

/** What is special about a connection. */
export function Marks({ needsSecret, pausedAt, from, test }: Pick<Connection, 'needsSecret' | 'pausedAt' | 'from' | 'test'>) {
  const { t } = useTexts()
  const marks = [
    needsSecret && (['bg-destructive-tint', t('mcp.mark.needsSecret')] as const),
    pausedAt !== null && (['bg-destructive-tint', t('mcp.mark.paused')] as const),
    test && (['bg-info-tint', t('mcp.mark.test')] as const),
    from === 'file' && (['bg-fill-selected', t('mcp.mark.file')] as const),
  ].filter((mark) => mark !== false)
  return marks.length === 0 ? null : (
    <ul className="mt-1 flex flex-wrap gap-1.5">
      {marks.map(([look, words]) => (
        <li key={words} className={`rounded-full px-2 py-0.5 text-label font-medium ${look}`}>
          {words}
        </li>
      ))}
    </ul>
  )
}

/** Connections that another administrator has to agree to. They stand with all other changes. */
export function Waiting({ area }: { area: string }) {
  const { t } = useTexts()
  const { data } = useAnswer('settings.list', { params: { area } })
  const names = (data?.proposals ?? []).filter(({ name }) => name.startsWith('connections.')).map(({ name }) => visible(name.slice('connections.'.length)))
  return names.length === 0 ? null : (
    <Notice title={t('mcp.waits', { names: names.join(', ') })}>
      <Link to={areaPath(area, 'changes')} className="underline underline-offset-2">
        {t('mcp.changes')}
      </Link>
    </Notice>
  )
}
