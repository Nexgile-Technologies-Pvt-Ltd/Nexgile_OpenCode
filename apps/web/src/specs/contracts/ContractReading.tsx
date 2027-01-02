/**
 * The reading view of an API contract (DSI-1): its routes (or the channels it sends and receives on) by group, each
 * opened to its inputs, body, answers and an example, in plain text and lists, for a person who does not read YAML.
 * It reads the text as it stands in the editor, someone else's typing included, off the page's thread
 * (`contract-worker.ts`); what one route holds is read when it is opened, so a file of 1,000 routes opens as fast as
 * one of ten.
 */
import { useDeferredValue, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/core'
import { contractPath } from '@nexgile/spec-model/contracts/files'
import type { ContractBody, ContractInput, ContractOutline, ContractRouteDetails, ContractRouteSummary, SchemaRow } from '@nexgile/spec-model/contracts/view'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { useKeptMost } from '../../shell/kept-place'
import { CommentMarkdown } from '../comments/markdown'
import { ShellLink, SkeletonRows } from '../components/parts'
import { filterRoutes, groupRoutes, rowPrefixes, type ContractPart } from './model'
import { runWithReferences, TooManyReferences, type ContractLibrary } from './references'
import { settledText } from './text'
import type { ContractClient, ContractTexts } from './worker-client'

/** The routes drawn at once; "Show more" adds as many again. */
export const ROUTES_SHOWN = 200
/** How long after the last change the list is read again. */
export const OUTLINE_DEBOUNCE_MS = 800

export type OutlineState =
  | { status: 'loading' }
  | { status: 'ready'; outline: ContractOutline; texts: ContractTexts }
  /** The text cannot be read as a contract (its errors are in the Checks tab). */
  | { status: 'unreadable' }
  /** It refers to more contracts than are read together. */
  | { status: 'tooMany' }
  | { status: 'failed' }

export interface ReadingTarget {
  documentId: string
  specSlug: string
  name: string
}

/** The contract's routes as its text stands, read again after a change; `reload` tries again after a failure. */
export function useContractOutline(editor: Editor | null, target: ReadingTarget, client: ContractClient, library: ContractLibrary): { state: OutlineState; reload(): void } {
  const [state, setState] = useState<OutlineState>({ status: 'loading' })
  const [round, setRound] = useState(0)
  const { documentId, specSlug, name } = target
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | null = null
    let mine = 0
    const read = async () => {
      timer = null
      if (stopped || editor.isDestroyed) return
      const turn = ++mine
      const path = contractPath(specSlug, name)
      const { text } = settledText(editor.state.doc)
      try {
        const done = await runWithReferences(client, library, { task: 'outline', path, text, others: [] }, `outline:${documentId}`)
        if (!done || stopped || turn !== mine) return
        setState(done.result.outline ? { status: 'ready', outline: done.result.outline, texts: { path, text, others: done.others } } : { status: 'unreadable' })
      } catch (error) {
        if (!stopped && turn === mine) setState({ status: error instanceof TooManyReferences ? 'tooMany' : 'failed' })
      }
    }
    const later = () => {
      if (timer !== null) clearTimeout(timer)
      timer = setTimeout(() => void read(), OUTLINE_DEBOUNCE_MS)
    }
    void read()
    editor.on('update', later)
    return () => {
      stopped = true
      if (timer !== null) clearTimeout(timer)
      editor.off('update', later)
    }
  }, [client, documentId, editor, library, name, round, specSlug])
  return {
    state,
    reload: () => {
      setState({ status: 'loading' })
      setRound((n) => n + 1)
    },
  }
}

export interface ContractReadingProps {
  state: OutlineState
  client: ContractClient
  /** The route that the page's address opens. */
  part?: ContractPart | null
  /** Where a requirement's number leads; null without a requirements document. */
  requirementsHref: string | null
  onRetry(): void
  /** Shows a line of the source text. */
  onShowLine(line: number): void
}

export function ContractReading({ state, client, part = null, requirementsHref, onRetry, onShowLine }: ContractReadingProps) {
  const { t } = useTranslation()
  if (state.status === 'loading') return <SkeletonRows rows={6} label={t('specs.contracts.read.loading')} />
  if (state.status === 'unreadable') return <Notice tone="info">{t('specs.contracts.read.unreadable')}</Notice>
  if (state.status === 'tooMany') return <Notice tone="info">{t('specs.contracts.errors.tooManyReferences')}</Notice>
  if (state.status === 'failed')
    return (
      <div className="flex flex-col items-start gap-2" data-contract-read-failed="">
        <Notice>{t('specs.contracts.read.failed')}</Notice>
        <SecondaryButton onClick={onRetry}>{t('specs.project.retry')}</SecondaryButton>
      </div>
    )
  return <Routes outline={state.outline} texts={state.texts} client={client} part={part} requirementsHref={requirementsHref} onShowLine={onShowLine} />
}

function Routes({ outline, texts, client, part, requirementsHref, onShowLine }: Omit<ContractReadingProps, 'state' | 'part' | 'onRetry'> & { part: ContractPart | null; outline: ContractOutline; texts: ContractTexts }) {
  const { t } = useTranslation()
  const id = useId()
  const [query, setQuery] = useState('')
  const wantedAt = part ? outline.routes.findIndex((route) => route.id === part.name) : -1
  const [shown, setShown] = useKeptMost('contract-routes', Math.max(ROUTES_SHOWN, wantedAt + 1))
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(part ? [part.name] : []))
  const [opened, setOpened] = useState(part)
  // a result of this contract chosen while it is open
  if (part !== opened) {
    setOpened(part)
    if (part) {
      setQuery('')
      setShown(Math.max(shown, wantedAt + 1))
      setOpen((now) => new Set(now).add(part.name))
    }
  }
  const wanted = useDeferredValue(query)
  const found = useMemo(() => filterRoutes(outline.routes, wanted), [outline, wanted])
  const groups = useMemo(() => groupRoutes(found.slice(0, shown)), [found, shown])
  const all = outline.routes.length + outline.omitted
  const events = outline.format === 'asyncapi'
  const toggle = (route: string) =>
    setOpen((now) => {
      const next = new Set(now)
      if (!next.delete(route)) next.add(route)
      return next
    })
  return (
    <section className="flex flex-col gap-4" aria-label={t('specs.contracts.read.label', { title: outline.title })} data-contract-reading={outline.format}>
      <div className="flex flex-col gap-1">
        <h2 className="break-words text-label font-semibold" data-contract-title="">{outline.title || t('specs.contracts.read.untitled')}</h2>
        <p className="text-label-sm text-foreground/70">
          {t(events ? 'specs.contracts.read.asyncapi' : 'specs.contracts.read.openapi', { version: outline.formatVersion })}
          {outline.version && <> · {t('specs.contracts.read.version', { version: outline.version })}</>}
        </p>
        <Description text={outline.description} />
        {outline.servers.length > 0 && (
          <p className="break-words text-label-sm text-foreground/70">
            {t('specs.contracts.read.servers')} <span className="font-mono">{outline.servers.join(', ')}</span>
          </p>
        )}
      </div>
      {all === 0 ? (
        <p className="text-label-sm text-foreground/70" data-contract-no-routes="">{t(events ? 'specs.contracts.read.noChannels' : 'specs.contracts.read.noRoutes')}</p>
      ) : (
        <>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-search`} className="text-label-sm font-medium">{t(events ? 'specs.contracts.read.searchChannels' : 'specs.contracts.read.search')}</label>
            <input
              id={`${id}-search`}
              type="search"
              autoComplete="off"
              spellCheck={false}
              maxLength={200}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value)
                setShown(ROUTES_SHOWN)
              }}
              className="h-9 w-full max-w-md rounded-md border border-border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
              data-contract-search=""
            />
            <p role="status" className="text-label-sm text-foreground/70" data-contract-count={found.length}>
              {wanted.trim() === '' ? t(events ? 'specs.contracts.read.channels' : 'specs.contracts.read.routes', { count: all }) : t('specs.contracts.read.found', { count: found.length, all: outline.routes.length })}
            </p>
          </div>
          {groups.map((group) => (
            <section key={group.tag ?? ''} className="flex flex-col gap-2" aria-label={group.tag ?? t('specs.contracts.read.ungrouped')}>
              {(group.tag !== null || groups.length > 1) && <h3 className="break-words text-label-sm font-semibold text-foreground/70">{group.tag ?? t('specs.contracts.read.ungrouped')}</h3>}
              <ul className="flex flex-col gap-1.5">
                {group.routes.map((route) => (
                  <RouteRow key={route.id} route={route} texts={texts} client={client} open={open.has(route.id)} wanted={part?.name === route.id ? part : null} requirementsHref={requirementsHref} onToggle={() => toggle(route.id)} onShowLine={onShowLine} />
                ))}
              </ul>
            </section>
          ))}
          {found.length > shown && (
            <div>
              <SecondaryButton onClick={() => setShown(shown + ROUTES_SHOWN)} data-contract-more="">{t('specs.contracts.read.more', { count: Math.min(ROUTES_SHOWN, found.length - shown) })}</SecondaryButton>
            </div>
          )}
          {outline.omitted > 0 && <p className="text-label-sm text-foreground/70">{t('specs.contracts.read.omitted', { count: outline.omitted })}</p>}
        </>
      )}
    </section>
  )
}

interface RouteRowProps {
  route: ContractRouteSummary
  texts: ContractTexts
  client: ContractClient
  open: boolean
  /** Not null for the route that the address opens: it is brought into view, with the focus on it. */
  wanted: ContractPart | null
  requirementsHref: string | null
  onToggle(): void
  onShowLine(line: number): void
}

/** The method as the person reads it: `GET`, "Sends", "Receives". */
function Method({ method }: { method: string }) {
  const { t } = useTranslation()
  const words = method === 'SEND' ? t('specs.contracts.read.sends') : method === 'RECEIVE' ? t('specs.contracts.read.receives') : method
  return <span className="inline-block min-w-14 shrink-0 rounded border border-border bg-foreground/[0.04] px-1.5 py-0.5 text-center font-mono text-label-sm font-medium">{words}</span>
}

function RouteRow({ route, texts, client, open, wanted, requirementsHref, onToggle, onShowLine }: RouteRowProps) {
  const { t } = useTranslation()
  const id = useId()
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!wanted) return
    button.current?.focus({ preventScroll: true })
    button.current?.scrollIntoView({ block: 'start' })
  }, [wanted])
  return (
    <li className="rounded-md border border-border" data-contract-route={route.id}>
      <button ref={button} type="button" aria-expanded={open} aria-controls={open ? `${id}-route` : undefined} onClick={onToggle} className="flex w-full scroll-mt-4 flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-3 py-2 text-left outline-none hover:bg-foreground/[0.03] focus-visible:ring-2 focus-visible:ring-accent">
        <Method method={route.method} />
        <span className={`min-w-0 break-all font-mono text-label-sm ${route.deprecated ? 'line-through' : ''}`}>{route.path}</span>
        {route.summary && <span className="min-w-0 break-words text-label-sm text-foreground/70">{route.summary}</span>}
        {route.deprecated && <span className="rounded border border-border px-1 text-label-sm">{t('specs.contracts.read.deprecated')}</span>}
        <span aria-hidden="true" className="ml-auto text-foreground/65">{open ? '−' : '+'}</span>
      </button>
      {open && (
        <div id={`${id}-route`} className="flex flex-col gap-4 border-t border-border px-3 py-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-label-sm">
            <span data-contract-requirements={route.requirements.join(',')}>
              {route.requirements.length === 0 ? (
                <span className="text-foreground/70">{t('specs.contracts.read.noRequirement')}</span>
              ) : (
                <>
                  {t('specs.contracts.read.requirements', { count: route.requirements.length })}{' '}
                  {route.requirements.map((one, i) => (
                    <span key={one}>
                      {i > 0 && ', '}
                      {requirementsHref ? <ShellLink href={requirementsHref} className="underline underline-offset-2">{one}</ShellLink> : one}
                    </span>
                  ))}
                </>
              )}
            </span>
            <button type="button" onClick={() => onShowLine(route.line)} className="rounded-sm underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-accent" data-contract-line={route.line}>
              {t('specs.contracts.read.showLine', { line: route.line })}
            </button>
          </div>
          <RouteDetails route={route.id} texts={texts} client={client} />
        </div>
      )}
    </li>
  )
}

function RouteDetails({ route, texts, client }: { route: string; texts: ContractTexts; client: ContractClient }) {
  const { t } = useTranslation()
  const [state, setState] = useState<{ status: 'loading' } | { status: 'ready'; details: ContractRouteDetails } | { status: 'failed' }>({ status: 'loading' })
  const [round, setRound] = useState(0)
  useEffect(() => {
    let current = true
    // what is shown stays while a newer text is read
    client.run({ task: 'route', route, ...texts }, `route:${route}`).then(
      (details) => {
        if (!current || details === undefined) return
        setState(details ? { status: 'ready', details } : { status: 'failed' })
      },
      () => current && setState({ status: 'failed' }),
    )
    return () => {
      current = false
    }
  }, [client, route, round, texts])
  if (state.status === 'loading') return <SkeletonRows rows={2} label={t('specs.contracts.read.loadingRoute')} />
  if (state.status === 'failed')
    return (
      <div className="flex flex-col items-start gap-2">
        <Notice>{t('specs.contracts.read.routeFailed')}</Notice>
        <SecondaryButton onClick={() => setRound((n) => n + 1)}>{t('specs.project.retry')}</SecondaryButton>
      </div>
    )
  return <ContractRouteBody details={state.details} />
}

/** A route written out (separate so the tests render it with `react-dom/server`). */
export function ContractRouteBody({ details }: { details: ContractRouteDetails }) {
  const { t } = useTranslation()
  const events = details.method === 'SEND' || details.method === 'RECEIVE'
  return (
    <div className="flex flex-col gap-4" data-contract-route-details={details.id}>
      <Description text={details.description} />
      {details.access.length > 0 && (
        <p className="break-words text-label-sm">
          <span className="font-medium">{t('specs.contracts.read.access')}</span> {details.access.join(', ')}
        </p>
      )}
      {(!events || details.inputs.length > 0 || details.body) && (
        <Part title={t('specs.contracts.read.inputs')} part="inputs">
          {details.inputs.length === 0 && !details.body && <p className="text-label-sm text-foreground/70">{t('specs.contracts.read.noInputs')}</p>}
          <Inputs inputs={details.inputs} />
          {details.body && (
            <div className="flex flex-col gap-2">
              <p className="text-label-sm font-medium">{t(details.body.required ? 'specs.contracts.read.bodyRequired' : 'specs.contracts.read.body')}</p>
              <Description text={details.body.description} />
              {details.body.content.map((content, i) => <Content key={`${i}:${content.type}`} content={content} />)}
            </div>
          )}
        </Part>
      )}
      <Part title={t(events ? 'specs.contracts.read.messages' : 'specs.contracts.read.outputs')} part="outputs">
        {details.outputs.length === 0 && <p className="text-label-sm text-foreground/70">{t(events ? 'specs.contracts.read.noMessages' : 'specs.contracts.read.noOutputs')}</p>}
        {details.outputs.map((output, i) => (
          <div key={`${i}:${output.name}`} className="flex flex-col gap-2 border-l-2 border-border pl-3" data-contract-output={output.name}>
            <div className="flex flex-col gap-0.5">
              <p className="break-words font-mono text-label-sm font-medium">{output.name}</p>
              <Description text={output.description} />
            </div>
            {output.headers.length > 0 && <Inputs inputs={output.headers} />}
            {output.content.map((content, j) => <Content key={`${j}:${content.type}`} content={content} />)}
          </div>
        ))}
      </Part>
    </div>
  )
}

/** The words of the file about one of its parts: Markdown, as both standards say. Drawn as a comment is: no HTML, no pictures, and only links that are safe to open. */
function Description({ text, className = 'max-w-prose' }: { text: string | null; className?: string }) {
  if (!text) return null
  return (
    <div className={className} data-contract-description="">
      <CommentMarkdown body={text} mentionLabel={(name) => name} />
    </div>
  )
}

function Part({ title, part, children }: { title: string; part: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2" data-contract-part={part}>
      <h4 className="text-label-sm font-semibold">{title}</h4>
      {children}
    </section>
  )
}

function Facts({ type, required, limits }: { type: string; required: boolean; limits: string | null }) {
  const { t } = useTranslation()
  return (
    <>
      <span className="text-foreground/70">{type}</span>
      {required && <span className="rounded border border-border px-1">{t('specs.contracts.read.required')}</span>}
      {limits && <span className="min-w-0 break-words text-foreground/70">{limits}</span>}
    </>
  )
}

const PLACES = new Set(['path', 'query', 'header', 'cookie'])

function Inputs({ inputs }: { inputs: readonly ContractInput[] }) {
  const { t } = useTranslation()
  if (inputs.length === 0) return null
  return (
    <ul className="flex flex-col gap-1.5">
      {inputs.map((input, i) => (
        <li key={`${i}:${input.in}:${input.name}`} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-label-sm" data-contract-input={input.name}>
          <span className="break-all font-mono font-medium">{input.name}</span>
          {input.in && <span className="text-foreground/70">{PLACES.has(input.in) ? t(`specs.contracts.read.in.${input.in}`) : input.in}</span>}
          <Facts type={input.type} required={input.required} limits={input.limits} />
          <Description text={input.description} className="w-full pl-4" />
        </li>
      ))}
    </ul>
  )
}

function Content({ content }: { content: ContractBody }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-2" data-contract-content={content.type}>
      {content.type && <p className="break-all font-mono text-label-sm text-foreground/70">{content.type}</p>}
      <SchemaRows rows={content.rows} />
      {content.cut && <p className="text-label-sm text-foreground/70">{t('specs.contracts.read.cut')}</p>}
      {content.example !== null && (
        <figure className="flex min-w-0 flex-col gap-1">
          <figcaption className="text-label-sm text-foreground/70">{t(content.exampleMade ? 'specs.contracts.read.exampleMade' : 'specs.contracts.read.example')}</figcaption>
          <pre dir="ltr" tabIndex={0} className="max-h-80 overflow-auto rounded-md border border-border bg-foreground/[0.03] p-2 font-mono text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent" data-contract-example="">{content.example}</pre>
        </figure>
      )}
    </div>
  )
}

function SchemaRows({ rows }: { rows: readonly SchemaRow[] }) {
  const { t } = useTranslation()
  const prefixes = useMemo(() => rowPrefixes(rows), [rows])
  if (rows.length === 0) return null
  return (
    <ul className="flex flex-col gap-1">
      {rows.map((row, i) => (
        <li key={i} style={{ paddingInlineStart: `min(${row.depth}rem, ${row.depth * 4}%)` }} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-label-sm" data-contract-row={`${prefixes[i]}${row.name}`}>
          {row.name && (
            <span className="break-all font-mono font-medium">
              {prefixes[i] && <span className="sr-only">{prefixes[i]}</span>}
              {row.name}
            </span>
          )}
          <Facts type={row.schema ? `${row.schema} (${row.type})` : row.type} required={row.required} limits={row.limits} />
          {row.again && <span className="text-foreground/70">{t('specs.contracts.read.again')}</span>}
          <Description text={row.description} className="w-full" />
        </li>
      ))}
    </ul>
  )
}
