/** The findings by repository, or by what is alike (SCN-1): the worst first. A press shows those of one group. */
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { CodeFindingGroup } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { ShellLink } from '../../shell/ShellLink'
import { SeverityMark } from './parts'
import { kindWord } from './words'

export function Groups({ groups, hrefOf, isOther }: { groups: readonly CodeFindingGroup[]; hrefOf(group: CodeFindingGroup): string; isOther: boolean }) {
  const { t } = useTranslation()
  const nameOf = ({ repository, dependency, kind, rule }: CodeFindingGroup): string =>
    repository ? written(repository.fullName) : dependency ? t('web.security.groups.package', { name: written(dependency.name) }) : kind && kind !== 'other' ? kindWord(t, kind) : rule ? written(rule) : t('web.security.kind.other')
  return (
    <ul role="list" className={`flex min-w-0 flex-col ${isOther ? 'opacity-60' : ''}`} aria-busy={isOther || undefined} data-finding-groups={groups.length}>
      {groups.map((group) => (
        <li key={group.key} className="relative flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-border px-3 py-3 last:border-b-0 hover:bg-fill-hover sm:px-4" data-group={group.key}>
          <div className="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
            <ShellLink href={hrefOf(group)} dir="auto" className="text-label font-semibold outline-none wrap-anywhere after:absolute after:inset-0 focus-visible:!ring-0 focus-visible:after:ring-2 focus-visible:after:ring-accent focus-visible:after:ring-inset">{nameOf(group)}</ShellLink>
            <p className="text-label-sm text-secondary">
              {t('web.security.groups.found', { count: group.total, number: formatNumber(group.total) })}
              {!group.repository && <> · {t('web.security.groups.repositories', { count: group.repositories, number: formatNumber(group.repositories) })}</>}
            </p>
          </div>
          <SeverityMark severity={group.worst} />
        </li>
      ))}
    </ul>
  )
}
