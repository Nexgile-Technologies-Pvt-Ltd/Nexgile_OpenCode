/** Two projects may have one title. Where somebody chooses one of them, each then says when it was changed last and by whom, so that nobody has to guess. */
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioProject } from '@nexgile/platform-client'
import { formatDateTime, lowerCase } from '../../format'

type Titled = Pick<StudioProject, 'title'>
const plain = ({ title }: Titled): string => lowerCase(written(title).normalize('NFKC').trim())

/** Whether another project of the list has the title too, as people read it. */
export function sharesTitle(all: readonly Titled[]): (project: Titled) => boolean {
  const seen = new Map<string, number>()
  for (const project of all) seen.set(plain(project), (seen.get(plain(project)) ?? 0) + 1)
  return (project) => (seen.get(plain(project)) ?? 0) > 1
}

export function LastChange({ project: { updatedAt, updatedBy } }: { project: Pick<StudioProject, 'updatedAt' | 'updatedBy'> }) {
  const { t } = useTranslation()
  const when = formatDateTime(updatedAt)
  return <span className="block text-secondary wrap-anywhere" data-last-change="">{updatedBy?.name ? t('studio.projects.changedBy', { when, name: updatedBy.name }) : t('studio.projects.changed', { when })}</span>
}
