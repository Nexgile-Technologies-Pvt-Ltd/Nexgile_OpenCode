/**
 * DOC-2.2: the feature tree in the left rail of a feature's page and a spec's page: the same tree, views, filter,
 * unread marks and moves as the Features page (`FeatureTree`), without file names and times, with the page's own
 * feature or spec marked (`aria-current="page"`) and scrolled into view. Beside the page where 1280 px are left for the
 * two, without the open agent drawer; narrower, a **Features** disclosure above the page, closed until opened. A project without features shows none of it.
 *
 * PGE-1: on the new screens the same tree stands in the tree of the document's page (`FeatureNavigator`), below the specification.
 */
import { useCallback, useId, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { useAgentDrawer, type AgentDrawerState } from '../agent/chat/drawer-state'
import { SpecsProblemNotice } from '../components/parts'
import { useLastRead } from '../hooks/useLastRead'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useMoveQuestion } from '../areas/PartReaders'
import { mayChangeFeatures } from '../permissions'
import { specsProblem } from '../specs-errors'
import { RetiredFeatures } from '../retirement/RetiredFeatures'
import { FeatureTree, FeatureTreeControls } from './FeatureTree'
import { titleMatches, type FeatureView } from './tree-model'
import { useFeatureTree } from './useFeatureTree'
import { serverNow } from '../../server-clock'

/** Where the rail stands beside the page: an open agent drawer takes its width away first, so that the text keeps room. */
export const navigatorWideQuery = (drawer: Pick<AgentDrawerState, 'project' | 'open' | 'width'> & { folded?: boolean }): string => `(min-width: ${1280 + (drawer.project && drawer.open && !drawer.folded ? drawer.width : 0)}px)`

export interface FeatureNavigatorProps {
  client: SpecsClient
  orgId: string
  orgSlug: string
  project: SpecProjectDetail
  currentFeatureId?: string | null
  currentSpecId?: string | null
}

function useWide(): boolean {
  const query = navigatorWideQuery(useAgentDrawer())
  const watch = useCallback((changed: () => void) => {
    const list = window.matchMedia(query)
    list.addEventListener('change', changed)
    return () => list.removeEventListener('change', changed)
  }, [query])
  return useSyncExternalStore(watch, () => window.matchMedia(query).matches, () => false)
}

/** The tree with its views and its filter. `nodes` counts what is in it: a project without features shows nothing. */
function useNavigator({ client, orgId, orgSlug, project, currentFeatureId = null, currentSpecId = null }: FeatureNavigatorProps, className: string, isPartOfTree = false) {
  const { t } = useTranslation()
  const { state: read, reload, move } = useFeatureTree(client, orgId, project.id)
  const state = useLastRead(`features:${project.id}`, read)
  const { ask, question } = useMoveQuestion(client, orgId, project)
  const [view, setView] = useState<FeatureView>('tree')
  const [filter, setFilter] = useState('')
  const nodes = state.status === 'ready' ? state.nodes : []
  const retired = (state.status === 'ready' && state.retired) || []
  const found = nodes.some((n) => titleMatches(n.title, filter)) || retired.some((r) => titleMatches(r.title, filter))
  const tree = (
    <div className="flex flex-col gap-2" data-feature-navigator={nodes.length}>
      <FeatureTreeControls view={view} filter={filter} onView={setView} onFilter={setFilter} compact />
      <div className={className}>
        <FeatureTree
          nodes={nodes}
          view={view}
          filter={filter}
          orgSlug={orgSlug}
          projectKey={project.key}
          mayMove={mayChangeFeatures(project)}
          label={t('specs.features.navigator.label')}
          now={serverNow()}
          compact
          isBroughtInSight={!isPartOfTree || currentFeatureId !== null}
          currentFeatureId={currentFeatureId}
          currentSpecId={currentSpecId}
          onMove={move}
          askMove={ask}
        />
        {filter.trim() !== '' && !found && (
          <p className="text-label-sm text-foreground/70" data-features-no-match="">
            {t('specs.features.tree.noMatch', { filter: filter.trim() })}
          </p>
        )}
        <RetiredFeatures retired={retired} filter={filter} orgSlug={orgSlug} projectKey={project.key} currentFeatureId={currentFeatureId} compact />
      </div>
    </div>
  )
  return { state, reload, tree, question, count: nodes.length + retired.length }
}

/** PGE-1: the features as the second part of a document's tree. */
export function FeatureNavigator(props: FeatureNavigatorProps) {
  const { t } = useTranslation()
  const id = useId()
  const { state, reload, tree, question, count } = useNavigator(props, 'p-0.5', true)
  if (state.status === 'error') return <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={() => void reload(false)} />
  if (count === 0) return null
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-1.5">
      <h3 id={id} className="px-1.5 text-label-sm font-semibold">{t('specs.features.navigator.title')}</h3>
      {tree}
      {question}
    </section>
  )
}

/** The page with the navigator beside it, or above it in a disclosure. */
export function WithFeatureNavigator({ children, ...props }: FeatureNavigatorProps & { children: ReactNode }) {
  const { t } = useTranslation()
  const { tree, question, count } = useNavigator(props, 'max-h-[70vh] overflow-y-auto p-0.5')
  const [open, setOpen] = useState(false)
  const wide = useWide()
  // the page's own part never moves in the DOM (its editor would start again): only the rail appears and goes
  return (
    <div className={`flex gap-4 ${wide ? 'items-start' : 'flex-col'}`} data-with-feature-navigator={count === 0 ? 'none' : wide ? 'rail' : 'disclosure'}>
      {count > 0 && (
        <nav aria-label={t('specs.features.navigator.label')} className={`shrink-0 ${wide ? 'sticky top-4 w-64' : 'w-full'}`}>
          {wide ? (
            <>
              <h2 className="mb-2 text-label-sm font-semibold">{t('specs.features.navigator.title')}</h2>
              {tree}
            </>
          ) : (
            <details className="rounded-md border border-border p-2" open={open} onToggle={(event) => setOpen(event.currentTarget.open)} data-feature-navigator-disclosure="">
              <summary className="cursor-pointer rounded-sm text-label-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('specs.features.navigator.title')}</summary>
              {open && <div className="pt-2">{tree}</div>}
            </details>
          )}
        </nav>
      )}
      <div className="min-w-0 flex-1">{children}</div>
      {question}
    </div>
  )
}
