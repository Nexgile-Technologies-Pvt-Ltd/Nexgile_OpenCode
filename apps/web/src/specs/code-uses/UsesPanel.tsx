/**
 * **Uses** beside a rule's evidence and on a component's page (DBR-4): what else uses the routine, without leaving the
 * place. Closed at first, and nothing is asked until a person opens it. It shows the nearest uses; the Uses page has them
 * all. Not there while `cloud.code_graph` is off.
 */
import { useCallback, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CodeUsesQuery, RequirementSourceCode } from '@nexgile/platform-client'
import { isExportedPlace } from '@nexgile/shared/codebase-index/exported-place'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { formatNumber } from '../../format'
import { useFlag } from '../../shell/flags'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { useQuietRead } from '../feature-rules/useQuietRead'
import { codeUsesPath } from '../paths'
import { usesRepositories } from './CodeUsesPage'
import { usesProblem } from './model'
import type { UsesClient } from './store'
import { NearestUses, USES_LINK, UsesResult } from './UsesResult'
import { useUses } from './useUses'

/** How many a panel lists. */
export const PANEL_USES = 10

/** The project a panel is in, and the way to it. */
export interface UsesPlace {
  orgId: string
  orgSlug: string
  projectId: string
  projectKey: string
}

export interface UsesPanelProps {
  place: UsesPlace
  client: UsesClient
  name: string
  /** Null: the person chooses among the project's repositories, when it has several. */
  repository: string | null
  /** The file it is in, which chooses between things of one name. */
  file?: string | null
  /** The level below the heading it stands under. */
  heading: 'h3' | 'h4'
}

/** What to ask about for lines of code: their routine, by its name alone, or else their file. Null for what no code uses: an object of a platform's export (DBR-9). */
export function usesOfCode(code: Pick<RequirementSourceCode, 'repositoryId' | 'path' | 'routine'>): Pick<UsesPanelProps, 'repository' | 'name' | 'file'> | null {
  if (!code.repositoryId || isExportedPlace(code.path, code.routine)) return null
  const routine = code.routine?.replace(/\s*\(.*$/s, '').trim()
  return { repository: code.repositoryId, name: routine || code.path, file: code.path }
}

export function UsesPanel(props: UsesPanelProps) {
  const { t } = useTranslation()
  const id = useId()
  const [open, setOpen] = useState(false)
  if (!useFlag('cloud.code_graph', props.place.orgId)) return null
  const Chevron = open ? ChevronDown : ChevronRight
  return (
    <div className="flex min-w-0 flex-col gap-2" data-uses-panel={props.name}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={`${id}-uses`}
        onClick={() => setOpen(!open)}
        className="flex w-fit max-w-full items-center gap-1.5 rounded-sm text-start text-label-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-accent"
        data-uses-open=""
      >
        <Chevron aria-hidden="true" className={`size-4 shrink-0 ${open ? '' : 'rtl:rotate-180'}`} />
        <span className="min-w-0 wrap-anywhere">{t('specs.codeUses.of', { name: props.name })}</span>
      </button>
      <div id={`${id}-uses`} hidden={!open} className="min-w-0">
        {open && (props.repository ? <PanelUses {...props} repository={props.repository} /> : <InRepository {...props} />)}
      </div>
    </div>
  )
}

/** Without a repository of its own: the project's only one, or the one a person chooses. */
function InRepository(props: UsesPanelProps) {
  const { t } = useTranslation()
  const id = useId()
  const { client, place } = props
  const [chosen, setChosen] = useState<string | null>(null)
  const read = useCallback(() => usesRepositories(client, place.orgId, place.projectId), [client, place.orgId, place.projectId])
  const { state, reload } = useQuietRead(read, place.orgId, place.projectId)
  if (state.status === 'loading') return <SkeletonRows rows={1} label={t('specs.codeUses.loading')} />
  if (state.status === 'error') return <SpecsProblemNotice problem={usesProblem(state.error)} onRetry={() => void reload(false)} />
  const repository = state.value.find((r) => r.id === chosen) ?? state.value[0]
  if (!repository) return <p className="text-label-sm text-foreground/70" data-uses-no-repository="">{t('specs.codeUses.errors.noRepository')}</p>
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {state.value.length > 1 && (
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-repository`} className="text-label-sm font-medium">{t('specs.codeUses.repository')}</label>
          <select id={`${id}-repository`} value={repository.id} onChange={(event) => setChosen(event.target.value)} className="h-9 w-full max-w-md min-w-0 rounded-md border border-border bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent" data-uses-repository="">
            {state.value.map((r) => <option key={r.id} value={r.id}>{r.fullName}</option>)}
          </select>
        </div>
      )}
      <PanelUses key={repository.id} {...props} repository={repository.id} />
    </div>
  )
}

function PanelUses({ place, client, name, repository, file, heading }: UsesPanelProps & { repository: string }) {
  const { t } = useTranslation()
  const [asked, setAsked] = useState<{ symbol: string; match: string | null }>({ symbol: name, match: file ?? null })
  const query: CodeUsesQuery = { repository, symbol: asked.symbol, ...(asked.match ? { match: asked.match } : {}) }
  const { snapshot, store } = useUses(client, place.orgId, place.projectId, query)
  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-md border border-border p-3" data-uses-result="">
      <UsesResult
        snapshot={snapshot}
        heading={heading}
        limit={PANEL_USES}
        pick={(thing, label, spoken) => (
          <button type="button" onClick={() => setAsked({ symbol: thing.name, match: thing.match })} aria-label={spoken} className={`text-start ${USES_LINK}`}>{label}</button>
        )}
        onStart={() => void store.start()}
        onAsk={() => void store.ask()}
      >
        {(answer, uses) => <NearestUses uses={uses.slice(0, PANEL_USES)} what={answer.target?.what} />}
      </UsesResult>
      {snapshot.answer?.state === 'answered' && (
        <ShellLink href={codeUsesPath(place.orgSlug, place.projectKey, { repository, name: asked.symbol, match: asked.match })} className={`w-fit text-label-sm ${USES_LINK}`} data-uses-all="">
          {snapshot.answer.total > PANEL_USES ? t('specs.codeUses.openAll', { uses: formatNumber(snapshot.answer.total) }) : t('specs.codeUses.openPage')}
        </ShellLink>
      )}
    </div>
  )
}
