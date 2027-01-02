/**
 * What a page says while Nexgile cannot read a repository of the project: which one, why, since when, and who can do something about it. The
 * repository stays connected and what was read of it stays, so without these words a page would tell what the code said before as if it was
 * now, or that no repository is connected.
 */
import { useCallback, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { TriangleAlert } from 'lucide-react'
import type { RepositoryUnread, SpecProjectDetail } from '@nexgile/platform-client'
import { canInstallApp } from '../../cloud/agents/agents-model'
import { formatNumber } from '../../format'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { momentWords } from '../differences/list-words'
import { useQuietRead } from '../feature-rules/useQuietRead'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { orgGitSettingsPath, projectSettingsPath } from '../paths'
import { projectAllows } from '../permissions'
import { ShellLink } from './parts'
import { SPECS_LINK_ACTION } from './specs-styles'

export type UnreadRepository = RepositoryUnread & { repository: string }

/** More of them are counted. */
const NAMED = 5
const WHY = { removed: 'specs.unread.why.removed', suspended: 'specs.unread.why.suspended' } as const

export interface UnreadRepositoriesProps {
  unread: readonly UnreadRepository[]
  org: Pick<CurrentOrg, 'slug' | 'role'>
  project: Pick<SpecProjectDetail, 'key' | 'allowed'>
  /** What it means for this page. */
  children?: ReactNode
}

export function UnreadRepositories({ unread, org, project, children }: UnreadRepositoriesProps) {
  const { t } = useTranslation()
  if (unread.length === 0) return null
  const why = ({ repository, why, since }: UnreadRepository) => {
    if (why === 'refused') return t('specs.unread.why.refused', { repository })
    if (since === null) return t('specs.unread.why.unknown', { repository })
    const { key, values } = momentWords(since)
    return t(WHY[why], { repository, when: t(key, values) })
  }
  const others = unread.length - NAMED
  const link = `${SPECS_LINK_ACTION} font-medium text-accent`
  return (
    <section aria-label={t('specs.unread.title', { count: unread.length, n: formatNumber(unread.length) })} className="flex min-w-0 flex-col gap-1 rounded-lg border border-info/50 bg-info-tint px-3 py-2.5 text-label-sm text-foreground wrap-anywhere" data-unread-repositories={unread.length}>
      <p className="flex min-w-0 items-start gap-2 font-semibold">
        <TriangleAlert aria-hidden="true" className="mt-px size-4 shrink-0 text-info" />
        {t('specs.unread.title', { count: unread.length, n: formatNumber(unread.length) })}
      </p>
      <ul className="flex min-w-0 flex-col gap-0.5">
        {unread.slice(0, NAMED).map((one) => <li key={one.repository} data-unread-why={one.why}>{why(one)}</li>)}
        {others > 0 && <li data-unread-others="">{t('specs.unread.more', { count: others, n: formatNumber(others) })}</li>}
      </ul>
      {children && <p data-unread-means="">{children}</p>}
      <p className="flex min-w-0 flex-wrap gap-x-4 gap-y-2">
        {canInstallApp(org) ? <ShellLink href={orgGitSettingsPath(org.slug)} className={link} data-unread-repair="">{t('specs.unread.repair')}</ShellLink> : <span data-unread-ask="">{t('specs.unread.ask')}</span>}
        {unread.some((one) => one.why === 'removed') && projectAllows(project, 'repositories.manage') && (
          <ShellLink href={projectSettingsPath(org.slug, project.key, 'repositories')} className={link} data-unread-take-out="">{t('specs.unread.takeOut')}</ShellLink>
        )}
      </p>
    </section>
  )
}

/** The same for a page that does not know them: it asks for the project's repositories. `none`: what stands there when all can be read. */
export function UnreadOfProject({ client, org, project, only, none = null, children }: { client: SpecsClient; org: CurrentOrg; project: SpecProjectDetail; only?: RepositoryUnread['why']; none?: ReactNode; children?: ReactNode }) {
  const read = useCallback(async () => {
    const all: UnreadRepository[] = []
    let cursor: string | undefined
    // a project has at most 200
    for (let page = 0; page < 3; page++) {
      const { items, nextCursor } = await client.call('specs.repositories.list', { params: { orgId: org.orgId, projectId: project.id }, query: { limit: 100, ...(cursor ? { cursor } : {}) } })
      all.push(...items.flatMap((r) => (r.unread && (!only || r.unread.why === only) ? [{ repository: r.fullName, ...r.unread }] : [])))
      if (!nextCursor || nextCursor === cursor) break
      cursor = nextCursor
    }
    return all
  }, [client, org.orgId, project.id, only])
  const { state } = useQuietRead(read, org.orgId, project.id)
  // while it is read, and when it could not be read, nothing is said of them; the page's own words, and what stands below, wait for the answer
  if (state.status === 'loading') return <div data-answer-waits="" />
  if (state.status === 'error' || state.value.length === 0) return <>{none}</>
  return <UnreadRepositories unread={state.value} org={org} project={project}>{children}</UnreadRepositories>
}
