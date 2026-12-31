import { useTranslation } from 'react-i18next'
import type { ProjectChatEntry } from '@nexgile/shared/threads/types'

/** PRQ-6: whose name the pull request has at the Git server, and for our bot why it is not the person's. */
export function PrCardName({ name }: Pick<Extract<ProjectChatEntry, { kind: 'pr_card' }>, 'name'>) {
  const { t } = useTranslation()
  if (!name) return null
  const words = name.as === 'person' ? t('threads.pr.name.person', { name: name.name })
    : name.beside ? t('threads.pr.name.botWith', { name: name.beside })
    : name.why ? t('threads.pr.name.botWhy', { why: t(`threads.pr.name.why.${name.why}`) }) : t('threads.pr.name.bot')
  return <div className="text-label-sm text-tertiary" data-testid="pr-card-name" data-name-as={name.as}>{words}</div>
}
