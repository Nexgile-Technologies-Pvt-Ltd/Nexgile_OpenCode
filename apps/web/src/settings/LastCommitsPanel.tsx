/**
 * PRQ-6: the last commits of the organisation's agents with whose name stands on each, under the choice of that name
 * (`CommitNamesPanel.tsx`), for owners and admins (`git.commits.list`). Our bot's says why it is ours, such as a schedule that no
 * person stands behind. The chat has its name and a link for whoever may open its workspace.
 */
import { useId, useMemo } from 'react'
import { ExternalLink, GitCommitHorizontal } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { AgentCommit } from '@nexgile/platform-client'
import { formatRelative } from '../format'
import { chatPath } from '../home/waiting-words'
import { useCurrentOrg } from '../shell/OrgRoute'
import { platform } from '../shell/platform'
import { SettingsCard } from './components/SettingsCard'
import { SettingsTable, type SettingsColumn } from './components/SettingsTable'
import { usePagedList } from './components/use-paged-list'

const WHY: Record<NonNullable<AgentCommit['why']>, string> = {
  no_person: 'web.settings.git.lastCommits.why.noPerson',
  schedule: 'web.settings.git.lastCommits.why.schedule',
  event: 'web.settings.git.lastCommits.why.event',
  service: 'web.settings.git.lastCommits.why.service',
  several: 'web.settings.git.lastCommits.why.several',
  not_linked: 'web.settings.git.lastCommits.why.notLinked',
  away: 'web.settings.git.lastCommits.why.away',
  no_sign_in: 'web.settings.git.lastCommits.why.noSignIn',
}

type Translate = (key: string, values?: Record<string, string>) => string

/** Whose name it is, as a person reads it. */
export function authorWords(commit: Pick<AgentCommit, 'as' | 'person'>, t: Translate): string {
  if (commit.as === 'person') return commit.person?.name || t('web.settings.git.lastCommits.left')
  return commit.as === 'bot_with_person' && commit.person?.name ? t('web.settings.git.lastCommits.botWith', { person: commit.person.name }) : t('web.settings.git.lastCommits.bot')
}

export const chatWords = (commit: Pick<AgentCommit, 'chat' | 'workspace'>, t: Translate): string => commit.chat?.title || t('web.settings.git.lastCommits.chatIn', { workspace: commit.workspace.name })

export const shortSha = (sha: string): string => sha.slice(0, 7)

/** The columns (tested on their own: `last-commits.test.tsx`). */
export function commitColumns(orgSlug: string, now: number, t: Translate): SettingsColumn<AgentCommit>[] {
  return [
    {
      key: 'chat',
      header: t('web.settings.git.lastCommits.thread'),
      className: 'w-full',
      cell: (commit) => {
        const name = chatWords(commit, t)
        return (
          <div className="flex min-w-40 flex-col gap-0.5">
            <span className="[overflow-wrap:anywhere]">
              {commit.chat
                ? <a href={chatPath(orgSlug, { workspaceId: commit.workspace.id, runnerProjectId: null, sessionId: commit.chat.sessionId })} className="font-medium text-foreground hover:underline" data-commit-chat="">{name}</a>
                : <span className="text-secondary">{name}</span>}
              {commit.why && <span className="text-caption text-secondary" data-commit-why={commit.why}> ({t(WHY[commit.why])})</span>}
            </span>
            {/* where a phone has no room for the column of the names */}
            <span className="text-secondary [overflow-wrap:anywhere] md:hidden" data-commit-author-small="">{authorWords(commit, t)}</span>
            <span className="text-caption text-secondary [overflow-wrap:anywhere]">
              {commit.repository} · <time dateTime={commit.committedAt}>{formatRelative(commit.committedAt, now)}</time>
            </span>
          </div>
        )
      },
    },
    {
      key: 'commit',
      header: t('web.settings.git.lastCommits.commit'),
      cell: commit => commit.url
        ? (
            <a href={commit.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono text-accent hover:underline" title={commit.sha} aria-label={t('web.settings.git.lastCommits.open', { commit: shortSha(commit.sha) })}>
              {shortSha(commit.sha)}
              <ExternalLink aria-hidden="true" className="size-3.5" />
            </a>
          )
        : <span className="font-mono" title={commit.sha}>{shortSha(commit.sha)}</span>,
    },
    {
      key: 'author',
      header: t('web.settings.git.lastCommits.author'),
      wideOnly: true,
      cell: commit => <span className="inline-block min-w-24 [overflow-wrap:anywhere]" data-commit-author={commit.as}>{authorWords(commit, t)}</span>,
    },
  ]
}

export function LastCommitsPanel() {
  const { t, i18n } = useTranslation()
  const org = useCurrentOrg()
  const id = useId()
  const [snapshot, list] = usePagedList<AgentCommit>(`git-commits:${org.orgId}`, cursor => platform.call('git.commits.list', { params: { orgId: org.orgId }, query: cursor ? { cursor } : {} }))
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the words of a language; `t` is another function at each render
  const columns = useMemo(() => commitColumns(org.slug, Date.now(), t), [org.slug, i18n.language, snapshot.items])
  const rowLabel = (commit: AgentCommit) => t('web.settings.git.lastCommits.row', { commit: shortSha(commit.sha), author: authorWords(commit, t), chat: chatWords(commit, t) })
  return (
    <div data-last-commits="">
      <SettingsCard id={`${id}-title`} icon={GitCommitHorizontal} title={t('web.settings.git.lastCommits.title')}>
        <SettingsTable
          name="last-commits"
          caption={t('web.settings.git.lastCommits.title')}
          columns={columns}
          snapshot={snapshot}
          rowKey={commit => commit.id}
          rowLabel={rowLabel}
          emptyText={t('web.settings.git.lastCommits.none')}
          onLoadMore={() => void list.loadMore()}
          onRetry={() => void (snapshot.items.length > 0 ? list.loadMore() : list.load())}
        />
      </SettingsCard>
    </div>
  )
}
