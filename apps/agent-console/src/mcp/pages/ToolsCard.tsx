/** The tools of a server: what each one does, as far as the server says it, and which ones an agent may use. A server can have hundreds. */
import { lookedFor } from '@nexgile/agent-spec/signs'
import { memo, useDeferredValue, useId, useMemo, useState, type ReactNode } from 'react'
import { useConsole, useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { useIsLong } from '../../ui/ListForm.tsx'
import { visible } from '../../ui/outside.ts'
import { Switch } from '../../ui/Switch.tsx'
import { goneOf, type Kind, type Offer } from '../words.ts'

/** More than these do not stand on one screen, so there is a search for them. */
const FEW = 12

export interface OfferProps {
  /** Null: nobody knows it, and `children` says why. */
  offer: Offer | null
  /** Null: the settings file says nothing about it, so whatever a package names and its owner has approved may be used. */
  chosen: Readonly<Record<Kind, readonly string[]>> | null
  /** Without it, nobody changes anything here. */
  onTurn?: ((kind: Kind, names: readonly string[], isOn: boolean) => void) | undefined
  /** Without it, there is no connection yet that a package could name. */
  onPackage?: ((kind: Kind, name: string) => void) | undefined
}

type Tool = Offer['tools'][number]
const EFFECTS = { reads: 'bg-success-tint text-success', changes: 'bg-info-tint text-info', final: 'bg-destructive-tint text-destructive', wide: 'bg-destructive-tint text-destructive' } as const
const hasWords = ({ name, title, description }: Tool, search: string): boolean => [name, title, description].some((text) => lookedFor(text ?? '').includes(search))
/** With the column of the switches, and without it. */
const COLUMNS = { yes: 'sm:grid sm:grid-cols-[2.25rem_minmax(0,2fr)_minmax(0,3.5fr)] sm:gap-x-3', no: 'sm:grid sm:grid-cols-[minmax(0,2fr)_minmax(0,3.5fr)] sm:gap-x-3' } as const

export function ToolsCard({ offer, chosen, onTurn, onPackage, children }: OfferProps & { children?: ReactNode }) {
  const { t } = useTexts()
  const { voice } = useConsole()
  const id = useId()
  const [search, setSearch] = useState('')
  const wanted = useDeferredValue(lookedFor(search.trim()))
  const tools = offer?.tools ?? NONE
  const shown = useMemo(() => (wanted === '' ? tools : tools.filter((tool) => hasWords(tool, wanted))), [tools, wanted])
  const isLong = useIsLong(tools.length > FEW)
  const on = useMemo(() => new Set(chosen?.tools), [chosen?.tools])
  const reading = useMemo(() => tools.filter(({ effect, hasOrders, problem }) => effect === 'reads' && !hasOrders && problem === null).map(({ name }) => name), [tools])
  const gone = offer && chosen ? goneOf(chosen.tools, tools.map(({ name }) => name)) : []
  const columns = COLUMNS[onTurn ? 'yes' : 'no']
  return (
    <section aria-labelledby={`${id}-title`} className="min-w-0 rounded-lg border bg-paper p-4">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 id={`${id}-title`} className="text-label-lg font-semibold">
          {offer ? t('mcp.tools.found', { count: tools.length }) : t('mcp.tools')}
        </h2>
        {onTurn && reading.length > 0 && (
          <button
            type="button"
            onClick={() => {
              onTurn('tools', reading, true)
              voice.say(t('mcp.tools.reading.done', { count: reading.length }))
            }}
            className="min-h-8 rounded-md text-label font-semibold text-accent underline-offset-2 hover:underline pointer-coarse:min-h-11"
          >
            {t('mcp.tools.reading', { count: reading.length })}
          </button>
        )}
      </div>
      {children}
      {offer && chosen && tools.length > 0 && <p className="mb-2 text-label text-secondary">{t('mcp.tools.chosen', { chosen: chosen.tools.length - gone.length, count: tools.length })}</p>}
      {isLong && (
        <label className="mb-2 block text-label">
          <span className="mb-1 block text-secondary">{t('mcp.tools.search')}</span>
          <input type="search" value={search} maxLength={200} onChange={(event) => setSearch(event.target.value)} className={FIELD} />
        </label>
      )}
      {offer && (
        <>
          <div aria-hidden className={`hidden border-b border-subtle pb-2 text-label text-secondary ${columns}`}>
            {onTurn && <span />}
            <span>{t('mcp.tool')}</span>
            <span>{t('mcp.tool.does')}</span>
          </div>
          {shown.length === 0 && gone.length === 0 ? (
            <p className="py-3 text-label">{t(tools.length === 0 ? 'mcp.tools.none' : 'mcp.tools.nothing')}</p>
          ) : (
            <ul aria-labelledby={`${id}-title`} className={`divide-y divide-subtle ${isLong ? 'max-h-[42rem] overflow-y-auto overscroll-contain' : ''}`}>
              {wanted === '' && gone.map((name) => <GoneRow key={`gone ${name}`} kind="tools" name={name} onTurn={onTurn} columns={columns} />)}
              {shown.map((tool) => (
                <ToolRow key={tool.name} tool={tool} isOn={chosen === null ? null : on.has(tool.name)} onTurn={onTurn} onPackage={onPackage} columns={columns} />
              ))}
            </ul>
          )}
        </>
      )}
      <p className="mt-3 text-label text-secondary">{t('mcp.tools.later')}</p>
    </section>
  )
}
const NONE: readonly never[] = []

const ToolRow = memo(function ToolRow({ tool: { name, title, description, effect, hasOrders, problem }, isOn, onTurn, onPackage, columns }: { tool: Tool; isOn: boolean | null; columns: string } & Pick<OfferProps, 'onTurn' | 'onPackage'>) {
  const { t } = useTexts()
  const id = useId()
  return (
    <li className={`py-3 ${columns}`}>
      {/* The words beside the switch are its name, so whoever presses them turns it too */}
      <label className={`flex min-w-0 items-start gap-3 max-sm:min-h-8 sm:contents ${onTurn ? 'cursor-pointer' : ''}`}>
        {onTurn && <Switch isOn={isOn ?? false} disabled={problem !== null && !isOn} aria-describedby={`${id}-does`} onTurn={(next) => onTurn('tools', [name], next)} className="mt-0.5" />}
        <span className="min-w-0 font-semibold wrap-anywhere">{visible(name)}</span>
      </label>
      <div className={`min-w-0 text-label ${onTurn ? 'max-sm:ms-12' : ''}`}>
        <div id={`${id}-does`}>
          <p className="wrap-anywhere">
            <Words text={title ?? description} />{' '}
            <span className={`inline-block rounded-xl px-2 py-0.5 text-label font-medium ${EFFECTS[effect]}`}>{t(`mcp.effect.${effect}`)}</span>
          </p>
          {title !== null && description !== null && description !== title && (
            <p className="text-label text-secondary wrap-anywhere">
              <Words text={description} />
            </p>
          )}
          {(effect === 'changes' || effect === 'final') && <p className="text-label text-secondary">{t('mcp.effect.changes.more')}</p>}
          {hasOrders && <p className="text-label font-medium text-destructive">{t('mcp.orders')}</p>}
          {problem !== null && <Unusable problem={problem} />}
        </div>
        {!onTurn && isOn !== null && <p className="text-label font-medium">{t(isOn ? 'mcp.isAllowed' : 'mcp.isNotAllowed')}</p>}
        {onPackage && problem === null && <PackageButton name={name} onClick={() => onPackage('tools', name)} />}
      </div>
    </li>
  )
})

/** What a server wrote, as far as it fits in a list. All of it stands behind "For a package". */
const Words = ({ text }: { text: string | null }) => (text === null || text === '' ? null : <>{visible(text.length > 300 ? `${text.slice(0, 300).toWellFormed()}…` : text)}</>)

export function Unusable({ problem }: { problem: string }) {
  const { t } = useTexts()
  return (
    <p className="text-label font-medium text-destructive wrap-anywhere">
      {t('mcp.unusable')} <span lang="en">{visible(problem)}</span>
    </p>
  )
}

export function PackageButton({ name, onClick }: { name: string; onClick(): void }) {
  const { t } = useTexts()
  return (
    <button type="button" aria-haspopup="dialog" aria-label={t('mcp.package.of', { name: visible(name) })} onClick={onClick} className="min-h-6 text-label font-medium underline underline-offset-2 pointer-coarse:min-h-11">
      {t('mcp.package')}
    </button>
  )
}

/** One that is allowed and that the server does not have any more. It opens nothing, and comes back with the server. */
export function GoneRow({ kind, name, onTurn, columns }: { kind: Kind; name: string; columns: string } & Pick<OfferProps, 'onTurn'>) {
  const { t } = useTexts()
  return (
    <li className={`py-3 ${columns}`}>
      <label className={`flex min-w-0 items-start gap-3 sm:contents ${onTurn ? 'cursor-pointer' : ''}`}>
        {onTurn && <Switch isOn onTurn={() => onTurn(kind, [name], false)} className="mt-0.5" />}
        <span className="min-w-0 font-semibold wrap-anywhere">{visible(name)}</span>
      </label>
      <p className={`text-label ${onTurn ? 'max-sm:ms-12' : ''}`}>{t('mcp.gone')}</p>
    </li>
  )
}

