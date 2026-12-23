/**
 * DOC-2.2: the feature tree in the left rail of a feature's page and a spec's page: the same tree, views, filter,
 * unread marks and moves as the Features page (`FeatureTree`), without file names and times, with the page's own
 * feature or spec marked (`aria-current="page"`) and scrolled into view. Beside the page from 1280 px wide; narrower, a
 * **Features** disclosure above the page, closed until opened. A project without features shows none of it.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useMoveQuestion } from '../areas/PartReaders'
import { mayChangeFeatures } from '../permissions'
import { RetiredFeatures } from '../retirement/RetiredFeatures'
import { FeatureTree, FeatureTreeControls } from './FeatureTree'
import { titleMatches, type FeatureView } from './tree-model'
import { useFeatureTree } from './useFeatureTree'

/** Where the rail stands beside the page. */
export const NAVIGATOR_WIDE_QUERY = '(min-width: 1280px)'

export interface FeatureNavigatorProps {
  client: SpecsClient
  orgId: string
  orgSlug: string
  project: SpecProjectDetail
  currentFeatureId?: string | null
  currentSpecId?: string | null
}

function useWide(): boolean {
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(NAVIGATOR_WIDE_QUERY).matches)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const query = window.matchMedia(NAVIGATOR_WIDE_QUERY)
    const change = () => setWide(query.matches)
    query.addEventListener('change', change)
    return () => query.removeEventListener('change', change)
  }, [])
  return wide
}

/** The page with the navigator beside it, or above it in a disclosure. */
export function WithFeatureNavigator({ client, orgId, orgSlug, project, currentFeatureId = null, currentSpecId = null, children }: FeatureNavigatorProps & { children: ReactNode }) {
  const { t } = useTranslation()
  const { state, move } = useFeatureTree(client, orgId, project.id)
  const { ask, question } = useMoveQuestion(client, orgId, project)
  const [view, setView] = useState<FeatureView>('tree')
  const [filter, setFilter] = useState('')
  const [open, setOpen] = useState(false)
  const wide = useWide()
  const nodes = state.status === 'ready' ? state.nodes : []
  const retired = (state.status === 'ready' && state.retired) || []
  const found = nodes.some((n) => titleMatches(n.title, filter)) || retired.some((r) => titleMatches(r.title, filter))
  const tree = (
    <div className="flex flex-col gap-2" data-feature-navigator={nodes.length}>
      <FeatureTreeControls view={view} filter={filter} onView={setView} onFilter={setFilter} compact />
      <div className="max-h-[70vh] overflow-y-auto p-0.5">
        <FeatureTree
          nodes={nodes}
          view={view}
          filter={filter}
          orgSlug={orgSlug}
          projectKey={project.key}
          mayMove={mayChangeFeatures(project)}
          label={t('specs.features.navigator.label')}
          now={Date.now()}
          compact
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
  // the page's own part never moves in the DOM (its editor would start again): only the rail appears and goes
  return (
    <div className="flex flex-col gap-4 xl:flex-row xl:items-start" data-with-feature-navigator={nodes.length + retired.length === 0 ? 'none' : wide ? 'rail' : 'disclosure'}>
      {nodes.length + retired.length > 0 && (
        <nav aria-label={t('specs.features.navigator.label')} className="w-full shrink-0 xl:sticky xl:top-4 xl:w-64">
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
