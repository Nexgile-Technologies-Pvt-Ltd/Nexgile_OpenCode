/** The agents of other platforms that agents of this area may ask, and which of ours they may ask. The address of the page has the search in it. */
import { lookedFor } from '@nexgile/agent-spec/signs'
import { type ReactNode, useMemo } from 'react'
import { mayConnect } from '../../http-services/address.ts'
import { wayWords } from '../../http-services/words.ts'
import { Marks, Waiting } from '../../mcp/pages/ServerList.tsx'
import { SettingsOff } from '../../new-parts/SettingsOff.tsx'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { type Shown, useConsole, useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { ListField, ListForm, useIsLong } from '../../ui/ListForm.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { agentPath, agentsPath } from '../address.ts'
import type { Agent, Agents } from '../words.ts'
import { Becomes, TheyAsk } from './TheyAsk.tsx'

const COLUMNS = 'md:grid md:grid-cols-[minmax(0,5fr)_minmax(0,3fr)_minmax(0,4fr)] md:gap-x-4'
/** More than these do not stand on one screen, so there is a search for them. */
const FEW = 10
const NONE: readonly never[] = []

/** `above`: the way to the other lists of this page. */
export function AgentList({ area, known, above }: { area: AreaOfMe; known: Shown<Agents>; above?: ReactNode }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const all = known.data?.agents ?? NONE
  const search = address.query().get('search')?.trim() ?? ''
  const found = useMemo(() => all.filter((one) => [one.name, one.address].some((text) => lookedFor(text).includes(lookedFor(search)))), [all, search])
  const isLong = useIsLong(search !== '' || all.length > FEW)
  const isAdministrator = maySee({ needs: 'other_agents.save' }, area.roles)
  const nothing = t(all.length === 0 ? 'a2a.none' : 'a2a.nothing')
  return (
    <Page title={t('connections.agents')} above={above} known={known}>
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('a2a.what')}</p>
      <div className="max-w-6xl space-y-4">
        {known.data?.canSave === false && isAdministrator && <Notice><SettingsOff area={area} says="mcp.onlyFile" /></Notice>}
        {area.features?.includes('settings') && maySee({ needs: 'settings.list' }, area.roles) && <Waiting area={area.id} />}
        <div className="grid items-start gap-4 xl:grid-cols-2">
          <section aria-labelledby="ours" className="min-w-0 space-y-4 rounded-lg border bg-paper p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="ours" className="text-title">
                {t('a2a.ours')}
              </h2>
              {mayConnect(area, 'other_agents.save') && <LinkButton look="main" to={agentPath(area.id, null)}>{t('a2a.add')}</LinkButton>}
            </div>
            {isLong && (
              <ListForm values={{ search }} from="" found={known.data ? { count: found.length, hasMore: false, nothing } : null} send={t('runs.list.find')} onSend={({ search: next = '' }) => address.go(agentsPath(area.id, next, address.query().get('card') ?? ''))} className="max-w-3xl">
                <ListField label={t('mcp.search')} className="min-w-0 flex-1 basis-64">
                  <input name="search" type="search" maxLength={200} defaultValue={search} className={FIELD} />
                </ListField>
              </ListForm>
            )}
            {found.length === 0 ? (
              <Notice>{nothing}</Notice>
            ) : (
              <div className="min-w-0">
                <div aria-hidden className={`hidden border-b border-subtle pb-2 text-label text-secondary ${COLUMNS}`}>
                  <span>{t('a2a.agent')}</span>
                  <span>{t('a2a.signIn')}</span>
                  <span>{t('a2a.mayUse')}</span>
                </div>
                <ul className="divide-y divide-subtle">
                  {found.map((one) => (
                    <Row key={one.name} area={area.id} agent={one} />
                  ))}
                </ul>
              </div>
            )}
          </section>
          <div className="min-w-0 space-y-4">
            <TheyAsk area={area} />
            <Becomes area={area} />
          </div>
        </div>
        <p className="max-w-prose text-label text-secondary">{t('a2a.tried')}</p>
      </div>
    </Page>
  )
}

function Row({ area, agent: { name, address, way, reads, changes, ...marks } }: { area: string; agent: Agent }) {
  const { t } = useTexts()
  const { label } = wayWords(way)
  return (
    <li className={`py-3 [contain-intrinsic-size:auto_4rem] [content-visibility:auto] ${COLUMNS}`}>
      <div className="min-w-0">
        <h3 className="font-semibold wrap-anywhere">
          <Link to={agentPath(area, name)} className="inline-flex min-h-6 items-center underline-offset-2 hover:underline pointer-coarse:min-h-11">
            {visible(name)}
          </Link>
        </h3>
        <p dir="ltr" className="text-label text-secondary wrap-anywhere">
          {visible(address)}
        </p>
      </div>
      <p className="min-w-0 text-label-sm wrap-anywhere">
        <span className="sr-only">{t('a2a.signIn')}: </span>
        {label ? t(label) : visible(way)}
      </p>
      <div className="min-w-0 text-label-sm">
        <p>
          <span className="sr-only">{t('a2a.mayUse')}: </span>
          {reads + changes === 0 ? t('a2a.mayUse.nothing') : t('a2a.mayUse.some', { reads, changes })}
        </p>
        <Marks {...marks} />
      </div>
    </li>
  )
}
