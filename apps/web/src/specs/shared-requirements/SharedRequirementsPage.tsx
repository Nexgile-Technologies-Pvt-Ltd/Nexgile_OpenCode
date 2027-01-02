/**
 * SGN-6: the requirements that a project shares with others, `/o/:orgSlug/specs/:projectKey/shared-requirements`
 * (docs/specs/shared-requirements.md): each with its version, how the places that use it stand, and whether its document says
 * something else by now. Those that need a look come first. A requirement is shared from its document.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Share2 } from 'lucide-react'
import type { SharedRequirement, SharedRequirements, SpecProjectDetail } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { Notice } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import { useWhoCan } from '../components/only-read'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useProjectEventsOf } from '../design-docs/links-store'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/WithProject'
import { featuresPath, sharedRequirementsPath } from '../paths'
import { countWords, sharedProblem } from './model'
import { BADGE } from './parts'

/** What the page of a list or of one requirement read last; it is read again when somebody publishes or withdraws. */
export function useSharedRead<T>(orgId: string, projectId: string, call: () => Promise<T>) {
  const [state, setState] = useState<{ status: 'loading' } | { status: 'ready'; value: T } | { status: 'error'; error: unknown }>({ status: 'loading' })
  const reads = useRef(0)
  const load = useCallback(async () => {
    const mine = ++reads.current
    try {
      const value = await call()
      if (mine === reads.current) setState({ status: 'ready', value })
    } catch (error) {
      // what is on the page stays while it cannot be read again
      if (mine === reads.current) setState((now) => (now.status === 'ready' ? now : { status: 'error', error }))
    }
  }, [call])
  useEffect(() => {
    void load()
    return () => {
      reads.current += 1
    }
  }, [load])
  useProjectEventsOf(orgId, projectId, (event) => event.type === 'shared_requirements.changed', () => void load())
  // the places that use it are in other projects, whose events do not come here
  useEffect(() => {
    const onFocus = () => void load()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [load])
  return { state, load }
}

/** What the document says beside the last version, where that is worth a look. */
export function DraftBadge({ item }: { item: Pick<SharedRequirement, 'draft' | 'withdrawn'> }) {
  const { t } = useTranslation()
  const { state } = item.draft
  if (item.withdrawn || state === 'same') return null
  return <span className={`${BADGE} border-info/50 bg-info-tint`} data-shared-draft={state}>{t(state === 'changed' ? 'specs.shared.draft.changed' : state === 'gone' ? 'specs.shared.draft.gone' : 'specs.shared.draft.unfit')}</span>
}

export function SharedRow({ item, href }: { item: SharedRequirement; href: string }) {
  const { t } = useTranslation()
  const counts = countWords(item.counts, item.withdrawn !== null)
  return (
    <li className="flex min-w-0 flex-col gap-1.5 px-4 py-4 text-label-sm sm:px-5" data-shared-requirement={item.requirementId}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <ShellLink href={href} className="min-w-0 rounded-sm text-label font-semibold wrap-anywhere underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"><span dir="auto">{t('specs.shared.name', { id: item.requirementId, title: item.title })}</span></ShellLink>
        {item.withdrawn && <span className={`${BADGE} border-border`} data-shared-withdrawn="">{t('specs.shared.withdrawn.badge', { date: formatDate(item.withdrawn.at) })}</span>}
        <DraftBadge item={item} />
      </div>
      <p className="text-foreground/70 wrap-anywhere">{t(item.specTitle ? 'specs.shared.versionIn' : 'specs.shared.version', { version: item.version, date: formatDate(item.publishedAt), spec: item.specTitle ?? '' })}</p>
      <p className="font-medium" data-shared-counts={`${item.counts.takenOver}/${item.counts.open}/${item.counts.different}/${item.counts.kept}`}>{t(counts.key, counts.values)}</p>
    </li>
  )
}

/** Those with something to do first: the document says something else, or places are open; the withdrawn ones that everybody decided on last. */
const rank = (s: SharedRequirement) => (!s.withdrawn && s.draft.state !== 'same' ? 0 : s.counts.open > 0 ? 1 : s.withdrawn ? 3 : 2)

export function SharedList({ value, at }: { value: SharedRequirements; at: { orgSlug: string; projectKey: string } }) {
  const { t } = useTranslation()
  const who = useWhoCan()
  if (value.items.length === 0)
    return (
      <ProjectEmpty icon={Share2} data-shared-empty="">
        <p className="max-w-xl text-label-sm text-muted-foreground">{who(value.mayPublish ? 'specs.shared.empty' : 'specs.shared.emptyRead')}</p>
      </ProjectEmpty>
    )
  const items = [...value.items].sort((a, b) => rank(a) - rank(b))
  return (
    <ul className={`${SPECS_PANEL} flex min-w-0 flex-col divide-y divide-border`} aria-label={t('specs.shared.title')} data-shared-list={items.length}>
      {items.map((item) => <SharedRow key={item.id} item={item} href={sharedRequirementsPath(at.orgSlug, at.projectKey, item.id)} />)}
    </ul>
  )
}

function SharedOf({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const { orgId } = org
  const { state, load } = useSharedRead(orgId, project.id, useCallback(() => client.call('specs.shared.list', { params: { orgId, projectId: project.id } }), [client, orgId, project.id]))
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="features" title={t('specs.shared.title')}>
      <nav aria-label={t('specs.parity.backLabel')}>
        <ShellLink href={featuresPath(org.slug, project.key)} className="text-label-sm text-foreground/70 hover:text-accent">{t('specs.parity.back')}</ShellLink>
      </nav>
      <section className="flex min-w-0 flex-col gap-4" aria-label={t('specs.shared.title')} data-shared-requirements={state.status}>
        <p className="max-w-3xl text-label-sm text-muted-foreground">{t('specs.shared.intro')}</p>
        {state.status === 'loading' && <SkeletonRows rows={4} label={t('specs.shared.loading')} />}
        {state.status === 'error' && <SpecsProblemNotice problem={sharedProblem(state.error)} onRetry={() => void load()} />}
        {state.status === 'ready' && (
          <>
            {!state.value.enabled && <Notice tone="info">{t('specs.shared.off')}</Notice>}
            <SharedList value={state.value} at={{ orgSlug: org.slug, projectKey: project.key }} />
          </>
        )}
      </section>
    </ProjectFrame>
  )
}

export default function SharedRequirementsPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <SharedOf key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
