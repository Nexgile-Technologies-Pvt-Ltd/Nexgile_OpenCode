/**
 * "Files nobody can read" (SRC-7, #910): `/o/<slug>/settings/unread-files`, for Owners and Admins (`knowledge.connect`): the
 * copied files that nobody of the organisation can open, by source and reason, with what opens them. A wrong rule and a
 * missing right are noticed here; the files' names are read when somebody asks for them, and nothing of what is in them.
 *
 * Who reads the files of a source is changed on the Knowledge page they are on, which each source links to.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { FileLock2 } from 'lucide-react'
import type { KnowledgeUnreadFiles } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ShellLink } from '../../specs/components/parts'
import { ClosedToggle } from '../../specs/knowledge/ClosedFiles'
import { closedKey, closedTodo, systemOf } from '../../specs/knowledge/readers-model'
import { SOURCES_ANCHOR } from '../../specs/knowledge/sources-model'
import { knowledgePath, orgKnowledgePath } from '../../specs/paths'
import { LoadFailed } from '../components/LoadFailed'
import { ListEmpty } from '../components/SettingsList'
import { SettingsLoading } from '../components/SettingsLoading'
import { SettingsColumn, SettingsPageHeading } from '../components/SettingsPageHeading'
import { useLoaded } from '../components/use-loaded'

type UnreadSource = KnowledgeUnreadFiles['sources'][number]

export default function UnreadFilesPage() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { state, reload } = useLoaded(org.orgId, () => platform.call('specs.knowledgeConnections.unreadFiles', { params: { orgId: org.orgId } }))
  return (
    <SettingsColumn>
      <SettingsPageHeading title={t('web.settings.unreadFiles.title')}>{t('web.settings.unreadFiles.description')}</SettingsPageHeading>
      {state.status === 'loading' && <SettingsLoading />}
      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} />}
      {state.status === 'ready' && <UnreadFiles found={state.data} org={org} />}
    </SettingsColumn>
  )
}

export function UnreadFiles({ found, org }: { found: KnowledgeUnreadFiles; org: { orgId: string; slug: string } }) {
  const { t, i18n } = useTranslation()
  const number = (value: number) => formatNumber(value, { locale: i18n.language || 'en' })
  if (found.sources.length === 0) return <ListEmpty icon={FileLock2} title={t('web.settings.unreadFiles.empty')}>{t('web.settings.unreadFiles.emptyHint')}</ListEmpty>
  return (
    <>
      <p className="text-label-sm font-medium" data-unread-files={found.files}>
        {t('web.settings.unreadFiles.total', {
          files: t('web.settings.unreadFiles.files', { count: found.files, number: number(found.files) }),
          sources: t('web.settings.unreadFiles.sources', { count: found.sourceCount, number: number(found.sourceCount) }),
        })}
        {found.sourceCount > found.sources.length && ` ${t('web.settings.unreadFiles.more', { number: number(found.sources.length) })}`}
      </p>
      <ul className="flex flex-col gap-4">
        {found.sources.map(source => <li key={source.id} className="min-w-0"><SourceCard source={source} org={org} /></li>)}
      </ul>
    </>
  )
}

function SourceCard({ source, org }: { source: UnreadSource; org: { orgId: string; slug: string } }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const files = (count: number) => t('web.settings.unreadFiles.files', { count, number: formatNumber(count, { locale: i18n.language || 'en' }) })
  const system = systemOf(source.kind)
  const place = source.project ? t('specs.knowledge.readers.closed.inProject', { project: source.project.name }) : t('web.settings.unreadFiles.inOrg')
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-raised p-4 shadow-lift-1 sm:p-6" data-unread-source={source.id}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id={id} className="min-w-0 text-label-lg font-semibold [overflow-wrap:anywhere]">{source.name}</h2>
          <p className="text-label-sm text-secondary [overflow-wrap:anywhere]">{system ? `${system}, ${place}` : place}</p>
        </div>
        <ShellLink
          href={`${source.project ? knowledgePath(org.slug, source.project.key) : orgKnowledgePath(org.slug)}#${SOURCES_ANCHOR}`}
          className="inline-flex min-h-6 items-center text-label-sm font-medium text-accent underline underline-offset-2"
          aria-label={t('web.settings.unreadFiles.changeOf', { source: source.name })}
        >
          {t('web.settings.unreadFiles.change')}
        </ShellLink>
      </div>
      <ul className="flex min-w-0 flex-col divide-y divide-border">
        {source.reasons.map(({ reason, files: count }) => {
          const words = t(closedKey(reason))
          const todo = closedTodo(reason, source.kind)
          return (
            <li key={reason} className="flex min-w-0 flex-col gap-1.5 py-3 text-label-sm first:pt-0 last:pb-0" data-unread-reason={reason}>
              <p className="break-words"><span className="font-semibold tabular-nums">{files(count)}:</span> {words}</p>
              <p className="break-words text-secondary">{t(todo.key, { right: todo.right })}</p>
              <ClosedToggle
                source={source}
                orgId={org.orgId}
                count={count}
                client={platform}
                reason={reason}
                said={null}
                show={{ words: t('web.settings.unreadFiles.show'), label: t('web.settings.unreadFiles.showOf', { source: source.name, reason: words }) }}
                hide={{ words: t('web.settings.unreadFiles.hide'), label: t('web.settings.unreadFiles.hideOf', { source: source.name, reason: words }) }}
              />
            </li>
          )
        })}
      </ul>
    </section>
  )
}
