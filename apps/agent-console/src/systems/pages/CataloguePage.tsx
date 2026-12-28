/** All systems with which agents can work without anybody having to write something: found by their name, or by the task, "send a mail". */
import { SUMMARIES } from '@nexgile/agent-connectors/catalogue'
import { type Group, GROUPS } from '@nexgile/agent-connectors/schema'
import { memo, type ReactNode, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { databasePath } from '../../databases/address.ts'
import { httpPath, mayConnect } from '../../http-services/address.ts'
import { OwnConnections } from '../../http-services/pages/OwnConnections.tsx'
import type { AreaOfMe } from '../../pages/index.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { Page } from '../../ui/Page.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { useHeard } from '../../ui/Voice.tsx'
import { cataloguePath, systemPath } from '../address.ts'
import { Mark, StatePill } from '../parts.tsx'
import { type Card, Catalogue, connectedIn, type Connected, systemState } from '../state.ts'
import { AskForSystem } from './AskForSystem.tsx'
import { SystemPanel } from './SystemPanel.tsx'

/** A person who writes does not want a new address with each letter, and a browser takes only a hundred of them in half a minute. */
const WRITTEN_MS = 400
const catalogue = new Catalogue(SUMMARIES)
const NONE: readonly Connected[] = []
const NO_CONNECTIONS: readonly never[] = []

interface Asked {
  find: string
  group: Group | null
  system: string | null
}
function askedIn(query: URLSearchParams): Asked {
  const group = query.get('group')
  return { find: query.get('find') ?? '', group: GROUPS.find((one) => one === group) ?? null, system: query.get('system') }
}

/** `above`: the way to the other lists of this page. */
export function CataloguePage({ area, above }: { area: AreaOfMe; above?: ReactNode }) {
  const { t, language } = useTexts()
  const { address } = useConsole()
  const place = usePlace()
  const known = useAnswer('connections.list', { params: { area: area.id } })
  const [asked, setAsked] = useState<Asked>(() => askedIn(address.query()))
  // the button "back", or the link to this page in the navigation
  useEffect(() => setAsked(askedIn(address.query())), [address, place])
  const path = cataloguePath(area.id, asked)
  useEffect(() => {
    const timer = setTimeout(() => `/${path}` !== address.here() && address.go(path, { replace: true }), WRITTEN_MS)
    return () => clearTimeout(timer)
  }, [address, path])

  const bySystem = useMemo(() => Map.groupBy(connectedIn(known.data?.connections ?? []), ({ ready }) => ready.app), [known.data])
  const used = [...bySystem.keys()].sort().join(' ')
  const [text, group] = [useDeferredValue(asked.find), useDeferredValue(asked.group)]
  const cards = useMemo(() => catalogue.find({ text, group, inUse: new Set(used.split(' ')) }), [text, group, used])
  const all = catalogue.apps.length
  const count = cards.length === all ? t('connections.count', { count: all }) : t('connections.count.of', { found: cards.length, all })
  useHeard(() => (cards.length === 0 ? t('connections.find.none') : count), { when: `${text.trim()} ${group}` })

  const focusOn = useFocusAfterDrawing()
  const panel = useRef<HTMLHeadingElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const chosen = catalogue.apps.find(({ id }) => id === asked.system)
  const choose = useMemo(() => (system: string) => {
    setAsked((before) => ({ ...before, system }))
    focusOn(() => panel.current)
  }, [focusOn])
  return (
    <Page
      title={t('connections.ready')}
      above={above}
      known={known}
      actions={
        <div className="flex flex-wrap gap-3">
          <AskForSystem suggested={cards.length === 0 ? text : ''} />
          {mayConnect(area) && (
            <>
              <LinkButton to={databasePath(area.id, null)}>{t('connect.newDatabase')}</LinkButton>
              <LinkButton look="main" to={httpPath(area.id, null)}>
                {t('connect.new')}
              </LinkButton>
            </>
          )}
        </div>
      }
    >
      <p className="-mt-3 mb-4 max-w-prose text-secondary sm:-mt-5">{t('connections.about')}</p>
      <div className="mb-4 flex flex-wrap items-end gap-x-4 gap-y-3">
        <label className="w-full text-label sm:w-72">
          <span className="mb-1 block text-secondary">{t('connections.find')}</span>
          <input ref={search} type="search" value={asked.find} maxLength={200} onChange={({ target: { value: find } }) => setAsked((before) => ({ ...before, find }))} className={FIELD} />
        </label>
        <div role="group" aria-label={t('connections.groups')} className="flex flex-wrap gap-1">
          {([null, ...GROUPS] as const).map((one) => (
            <Button key={one ?? 'all'} aria-pressed={asked.group === one} onClick={() => setAsked((before) => ({ ...before, group: one }))} className="aria-pressed:border-accent aria-pressed:bg-fill-selected">
              {t(`connections.group.${one ?? 'all'}`)}
            </Button>
          ))}
        </div>
        <p className="ms-auto pb-2 text-label text-secondary">{count}</p>
      </div>
      {group === null && <OwnConnections area={area} connections={known.data?.connections ?? NO_CONNECTIONS} find={text} />}
      {cards.length === 0 ? (
        <div className="space-y-3 rounded-lg border border-subtle bg-paper px-4 py-4">
          <p className="font-medium">{t('connections.find.none')}</p>
          <p className="text-label text-secondary">{t('connections.find.none.more')}</p>
          <Button
            onClick={() => {
              setAsked({ find: '', group: null, system: null })
              search.current?.focus()
            }}
          >
            {t('connections.find.clear')}
          </Button>
        </div>
      ) : (
        <ul aria-label={t('connections.ready')} className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-3">
          {cards.map((card) => (
            <SystemCard key={card.app.id} area={area.id} card={card} language={language} connections={bySystem.get(card.app.id) ?? NONE} isChosen={card.app.id === asked.system} choose={choose} />
          ))}
        </ul>
      )}
      {chosen && <SystemPanel key={chosen.id} heading={panel} area={area} app={chosen} connections={bySystem.get(chosen.id) ?? NONE} known={known} />}
    </Page>
  )
}

interface SystemCardProps {
  area: string
  card: Card
  language: 'en' | 'de'
  connections: readonly Connected[]
  isChosen: boolean
  choose(system: string): void
}
/** There may be a thousand, and none of them changes while somebody writes into the search. */
const SystemCard = memo(function SystemCard({ area, card: { app, found }, language, connections, isChosen, choose }: SystemCardProps) {
  const { t } = useTexts()
  return (
    <li className={`flex flex-col rounded-xl border bg-paper [content-visibility:auto] [contain-intrinsic-size:auto_7rem] ${isChosen ? 'border-accent' : 'border-subtle'}`}>
      <button type="button" aria-pressed={isChosen} onClick={() => choose(app.id)} className="flex w-full grow items-start gap-3 rounded-xl px-3 py-3 text-start hover:bg-fill-hover">
        <Mark name={app.name} />
        <span className="min-w-0">
          <span className="block font-semibold break-words">{app.name}</span>
          <span className="mb-1.5 block text-label break-words text-secondary">{app.short[language]}</span>
          <StatePill state={systemState(connections)} />
        </span>
      </button>
      {found.length > 0 && (
        <ul className="flex flex-wrap gap-x-3 border-t border-subtle px-3 py-1 text-label">
          {found.map(({ kind, id }) => (
            <li key={`${kind}/${id}`} className="min-w-0">
              <Link to={systemPath(area, app.id, { [kind]: id })} className="inline-flex min-h-8 items-center break-words underline underline-offset-2 pointer-coarse:min-h-11">
                {catalogue.titleOf(app.id, { kind, id }, language)}
                <span className="sr-only"> {t('connections.found.in', { system: app.name })}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </li>
  )
})
