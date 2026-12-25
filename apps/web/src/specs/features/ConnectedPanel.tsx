/**
 * The Connected tab of a feature document's page (DOC-6): everything connected to the feature
 * (`specs.features.connected`), grouped: its specs (open ones first) with how much of their work is done, their
 * designs, the system design documents it links to or that link to it, its specs' work items with their status, its
 * code links with the status of their last check, the test cases of its specs' criteria and the feedback themes it
 * mentions or that are linked to its specs or their work items. Each row opens the item. What the person may not read
 * is not in the answer (test cases while the Tests module is off: the group is not shown).
 *
 * **Show as a graph** draws the same items as a Mermaid flowchart with the existing preview's renderer (loaded the
 * first time), in a dialog wide enough for it; the list stays, so the graph is never the only way to the items. The list is read again when
 * SPC-02's project event stream says something changed; a read that fails says so with Retry, and a later quiet read
 * that fails keeps the list. The tab changes nothing.
 */
import { LoadingStatus } from '../../shell/LoadingState'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { FeatureConnected } from '@nexgile/platform-client'
import { nameProps } from '../../shell/display'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { ShellLink } from '../components/parts'
import { previewOf } from '../design-docs/mermaid-preview'
import { eventsProjectOf, type SpecDocumentContext } from '../editor/registries'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { statusLabel } from '../items/statuses'
import { designDocPath, specPath, testCasePath, themePath, workItemPath } from '../paths'
import { TYPE_KEYS } from '../phase'
import { specsProblem } from '../specs-errors'
import { STATUS_KEYS as CASE_STATUS_KEYS } from '../tests/model'
import { THEME_STATUS_KEYS } from '../feedback/model'
import { projectKeyOfPage } from './ChangesPanel'
import { codePlace, codeStatusKey, connectedGraph, DIRECTION_KEYS, GROUP_KEYS, groupSize, nothingConnected, shownGroups, VIA_KEYS, type ConnectedGroup } from './connected-model'

type State = { status: 'loading' } | { status: 'ready'; connected: FeatureConnected } | { status: 'error'; error: unknown }

/** Where the rows open: null when the page's address does not say the organisation and project. */
export interface ConnectedPlace {
  orgSlug: string
  projectKey: string
}

export interface ConnectedListProps {
  state: State
  place: ConnectedPlace | null
  onRetry(): void
  /** The graph (the panel passes `ConnectedGraph`; unit tests leave it out). */
  graph?: (connected: FeatureConnected) => ReactNode
}

const rowClass = 'flex flex-col gap-0.5 border-t border-border pt-2 first:border-t-0 first:pt-0'
const muted = 'text-foreground/70'

function ItemLink({ href, children, ...rest }: { href: string | null; children: ReactNode } & Record<`data-${string}`, string>) {
  return href ? (
    <ShellLink href={href} className="min-w-0 break-words font-medium underline-offset-2 hover:underline" {...rest}>
      {children}
    </ShellLink>
  ) : (
    <span className="min-w-0 break-words font-medium" {...rest}>
      {children}
    </span>
  )
}

function GroupRows({ group, connected: c, place }: { group: ConnectedGroup; connected: FeatureConnected; place: ConnectedPlace | null }) {
  const { t } = useTranslation()
  const at = <T,>(make: (p: ConnectedPlace) => T): T | null => (place ? make(place) : null)
  switch (group) {
    case 'specs':
      return c.specs.map((s) => (
        <li key={s.id} className={rowClass} data-connected-spec={s.slug} data-spec-state={s.state}>
          <span className="flex flex-wrap items-baseline gap-x-2">
            <ItemLink href={at((p) => specPath(p.orgSlug, p.projectKey, s.slug))}>
              <span {...nameProps(s.title, 120)} />
            </ItemLink>
            <span className={muted}>{t(TYPE_KEYS[s.type])}</span>
          </span>
          <span className={muted}>
            {t(s.state === 'finished' ? 'specs.features.connected.spec.finished' : 'specs.features.connected.spec.open')}
            {' · '}
            {s.workItems.total === 0 ? t('specs.features.connected.spec.noItems') : t('specs.features.connected.spec.items', { count: s.workItems.total, done: s.workItems.done })}
          </span>
        </li>
      ))
    case 'designs':
      return c.designs.map((d) => (
        <li key={d.documentId} className={rowClass} data-connected-design={d.specSlug}>
          <ItemLink href={at((p) => specPath(p.orgSlug, p.projectKey, d.specSlug, 'design'))}>
            <span {...nameProps(t('specs.features.connected.design.of', { spec: d.specTitle }), 140)} />
          </ItemLink>
        </li>
      ))
    case 'systemDesigns':
      return c.systemDesigns.map((d) => (
        <li key={d.documentId} className={rowClass} data-connected-system-design={d.name} data-direction={d.direction}>
          <ItemLink href={d.name ? at((p) => designDocPath(p.orgSlug, p.projectKey, d.name)) : null}>
            <span {...nameProps(d.title || d.name, 120)} />
          </ItemLink>
          <span className={muted}>{t(DIRECTION_KEYS[d.direction])}</span>
        </li>
      ))
    case 'workItems':
      return c.workItems.map((w) => (
        <li key={w.id} className={rowClass} data-connected-item={w.key} data-item-status={w.status}>
          <span className="flex flex-wrap items-baseline gap-x-2">
            <span className="font-mono">{w.key}</span>
            <ItemLink href={at((p) => workItemPath(p.orgSlug, p.projectKey, w.key))}>
              <span {...nameProps(w.title, 120)} />
            </ItemLink>
          </span>
          <span className={muted}>{statusLabel(t, w)}</span>
        </li>
      ))
    case 'codeLinks':
      return c.codeLinks.map((l) => (
        <li key={l.id} className={rowClass} data-connected-code={l.targetPath ?? l.href} data-link-status={l.status}>
          <code className="break-all font-mono">{codePlace(l)}</code>
          <span className={muted}>{t(codeStatusKey(l))}</span>
        </li>
      ))
    case 'testCases':
      return (c.testCases ?? []).map((tc) => (
        <li key={tc.id} className={rowClass} data-connected-test-case={tc.number} data-case-status={tc.status}>
          <span className="flex flex-wrap items-baseline gap-x-2">
            <span className="font-mono">{`TC-${tc.number}`}</span>
            <ItemLink href={at((p) => testCasePath(p.orgSlug, p.projectKey, tc.number))}>
              <span {...nameProps(tc.title, 120)} />
            </ItemLink>
          </span>
          <span className={muted}>
            {t(CASE_STATUS_KEYS[tc.status])}
            {' · '}
            {[
              ...(tc.criteria.length > 0 || tc.rules.length === 0 ? [t('specs.features.connected.testCase.criteria', { count: tc.criteria.length })] : []),
              ...(tc.rules.length > 0 ? [t('specs.features.connected.testCase.rules', { count: tc.rules.length })] : []),
            ].join(' · ')}
          </span>
        </li>
      ))
    case 'themes':
      return (c.themes ?? []).map((th) => (
        <li key={th.id} className={rowClass} data-connected-theme={th.number} data-theme-status={th.status}>
          <span className="flex flex-wrap items-baseline gap-x-2">
            <span className="font-mono">{`THM-${th.number}`}</span>
            <ItemLink href={at((p) => themePath(p.orgSlug, p.projectKey, `THM-${th.number}`))}>
              <span {...nameProps(th.title, 120)} />
            </ItemLink>
          </span>
          <span className={muted}>
            {t(THEME_STATUS_KEYS[th.status])}
            {' · '}
            {th.via.map((v) => t(VIA_KEYS[v])).join(', ')}
          </span>
        </li>
      ))
  }
}

/** The tab's body, apart from the requests (unit tests render it with `react-dom/server`). */
export function ConnectedList({ state, place, onRetry, graph }: ConnectedListProps) {
  const { t } = useTranslation()
  if (state.status === 'loading') return <LoadingStatus aria-busy="true">{t('specs.features.connected.loading')}</LoadingStatus>
  if (state.status === 'error') {
    return (
      <div className="flex flex-col items-start gap-2" role="alert" data-feature-connected-error="">
        <p className="text-label-sm">{t(specsProblem(state.error).key)}</p>
        <SecondaryButton onClick={onRetry}>{t('specs.features.connected.retry')}</SecondaryButton>
      </div>
    )
  }
  const c = state.connected
  const groups = shownGroups(c).filter((g) => groupSize(c, g).count > 0)
  return (
    <section className="flex flex-col gap-3 text-label-sm" data-feature-connected={groups.length}>
      <p className="text-foreground/70">{t('specs.features.connected.intro')}</p>
      {nothingConnected(c) ? (
        <p className="text-foreground/70" data-feature-connected-empty="">{t('specs.features.connected.none')}</p>
      ) : (
        <>
          {graph?.(c)}
          {groups.map((g) => {
            const size = groupSize(c, g)
            const headingId = `feature-connected-${g}`
            return (
              <section key={g} className="flex flex-col gap-1.5" data-connected-group={g} aria-labelledby={headingId}>
                <h3 id={headingId} className="flex items-baseline gap-2 text-label-lg font-semibold">
                  {t(GROUP_KEYS[g])}
                  <span className="font-normal text-foreground/70">{size.count}</span>
                </h3>
                <ul className="flex flex-col gap-2">
                  <GroupRows group={g} connected={c} place={place} />
                </ul>
                {size.listed < size.count && (
                  <p className="text-foreground/70" data-connected-more="">
                    {t('specs.features.connected.more', { listed: size.listed, count: size.count })}
                  </p>
                )}
              </section>
            )
          })}
        </>
      )}
    </section>
  )
}

type Render = (code: string) => string
let renderer: Promise<Render> | null = null

/** The preview's renderer, loaded once (it brings `beautiful-mermaid`, kept out of the page's first load). */
function loadRenderer(): Promise<Render> {
  renderer ??= import('@nexgile/ui/markdown/mermaid-inline-svg').then((m) => m.renderInlineMermaidSvg)
  return renderer
}

/** The drawing is scaled to the dialog's width, but not below this share of its own size. */
export const GRAPH_MIN_SCALE = 0.8

type GraphState = { status: 'drawing' } | { status: 'drawn'; svg: string } | { status: 'failed' }

/**
 * **Show as a graph** and its dialog: the side panel is narrow, so the drawing opens in a wide dialog, scaled to its
 * width (never above its own size nor below `GRAPH_MIN_SCALE` of it) and scrolled, also by keyboard, when it is larger. The renderer's text is cleaned by DOMPurify's SVG
 * profiles; it is parsed in a detached document (which runs and loads nothing) and only its `<svg>` element is moved
 * in, as in the Mermaid preview. Escape or Close gives the focus back to the button.
 */
export function ConnectedGraph({ connected, render = loadRenderer }: { connected: FeatureConnected; render?: () => Promise<Render> }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [shown, setShown] = useState<GraphState>({ status: 'drawing' })
  const holder = useRef<HTMLDivElement | null>(null)
  const source = connectedGraph(connected, t, (w) => statusLabel(t, w))

  useEffect(() => {
    if (!open) return
    let gone = false
    setShown({ status: 'drawing' })
    render().then(
      (draw) => {
        if (gone) return
        const preview = previewOf(source, draw)
        setShown(preview.kind === 'svg' ? { status: 'drawn', svg: preview.svg } : { status: 'failed' })
      },
      () => {
        if (!gone) setShown({ status: 'failed' })
      },
    )
    return () => {
      gone = true
    }
  }, [open, source, render])

  useEffect(() => {
    const el = holder.current
    if (!el) return
    const root = shown.status === 'drawn' ? new DOMParser().parseFromString(shown.svg, 'text/html').body.firstElementChild : null
    if (root && root.localName === 'svg') {
      const svg = document.importNode(root, true) as SVGSVGElement
      const natural = Number.parseFloat(svg.getAttribute('width') ?? '')
      svg.setAttribute('aria-hidden', 'true')
      svg.setAttribute('width', '100%')
      svg.removeAttribute('height')
      svg.style.height = 'auto'
      // never above its own size, never below four fifths of it (smaller text is not readable): a narrow window scrolls
      if (Number.isFinite(natural) && natural > 0) {
        svg.style.maxWidth = `${natural}px`
        svg.style.minWidth = `${Math.round(natural * GRAPH_MIN_SCALE)}px`
        svg.setAttribute('data-natural-width', String(Math.round(natural)))
      }
      el.replaceChildren(svg)
    } else el.replaceChildren()
  }, [shown, open])

  const title = connected.feature.title || connected.feature.name
  return (
    <div className="flex flex-col items-start gap-2" data-connected-graph={open ? shown.status : 'closed'}>
      <SecondaryButton aria-haspopup="dialog" onClick={() => setOpen(true)} data-connected-graph-toggle="">
        {t('specs.features.connected.showGraph')}
      </SecondaryButton>
      {open && (
        <SettingsDialog
          name="feature-connected-graph"
          wide="xl"
          title={t('specs.features.connected.graphTitle', { title })}
          description={t('specs.features.connected.graphIntro')}
          onClose={() => setOpen(false)}
          actions={
            <SecondaryButton onClick={() => setOpen(false)} data-connected-graph-close="">
              {t('specs.features.connected.closeGraph')}
            </SecondaryButton>
          }
        >
          {shown.status === 'drawing' && (
            <p className="text-label-sm text-foreground/70" aria-busy="true">
              {t('specs.features.connected.graphDrawing')}
            </p>
          )}
          {shown.status === 'failed' && (
            <p className="text-label-sm" role="alert">
              {t('specs.features.connected.graphFailed')}
            </p>
          )}
          <div
            ref={holder}
            role="img"
            aria-label={t('specs.features.connected.graphLabel', { title })}
            tabIndex={0}
            hidden={shown.status !== 'drawn'}
            className="max-h-[70vh] w-full overflow-auto rounded border border-border p-2 focus-visible:outline-2 focus-visible:outline-accent"
            data-connected-graph-drawing=""
          />
        </SettingsDialog>
      )}
    </div>
  )
}

export function ConnectedPanel({ ctx, client = platform }: { ctx: SpecDocumentContext; client?: Pick<SpecsClient, 'call'> }) {
  const org = useOptionalCurrentOrg()
  const [state, setState] = useState<State>({ status: 'loading' })
  const round = useRef(0)
  const mounted = useRef(true)

  const load = useCallback(
    async (quiet: boolean) => {
      const mine = ++round.current
      if (!quiet) setState({ status: 'loading' })
      try {
        const connected = await client.call('specs.features.connected', { params: { orgId: ctx.orgId, documentId: ctx.documentId } })
        if (mine === round.current && mounted.current) setState({ status: 'ready', connected })
      } catch (error) {
        if (mine !== round.current || !mounted.current) return
        // a quiet read that fails keeps the list
        setState((prev) => (quiet && prev.status === 'ready' ? prev : { status: 'error', error }))
      }
    },
    [client, ctx.documentId, ctx.orgId],
  )

  useEffect(() => {
    mounted.current = true
    void load(false)
    return () => {
      mounted.current = false
    }
  }, [load])
  useProjectEvents(ctx.orgId, eventsProjectOf(ctx), () => void load(true))

  const key = projectKeyOfPage()
  return <ConnectedList state={state} place={org && key ? { orgSlug: org.slug, projectKey: key } : null} onRetry={() => void load(false)} graph={(connected) => <ConnectedGraph connected={connected} />} />
}
