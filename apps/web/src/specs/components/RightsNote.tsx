import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { OwnRights, RightsNews } from '../hooks/use-own-rights'
import { AlertCard } from './AlertCard'

const TITLES: Record<Exclude<RightsNews['about'], 'role'>, string> = {
  onlyRead: 'specs.project.rights.onlyRead',
  canChange: 'specs.project.rights.canChange',
  other: 'specs.project.rights.other',
}

/** Over the page, wherever the reader is in it: what they may do here has changed, and why buttons went or came. */
export function RightsNote({ rights }: { rights: OwnRights }) {
  const { t } = useTranslation()
  const { news } = rights
  if (!news) return null
  const title = news.about === 'role' ? t('specs.project.rights.role', { role: t(`specs.members.role.${news.project.myRole}`) }) : t(TITLES[news.about])
  return createPortal(
    <div className="fixed inset-x-4 bottom-4 z-30 mx-auto max-w-md rounded-lg bg-card shadow-elev-2" data-rights-note={news.isWaiting ? 'waiting' : news.isLess ? 'less' : 'more'}>
      {news.isWaiting
        ? <AlertCard appeared kind="warning" title={title} text={t('specs.project.rights.waiting')} main={{ label: t('specs.project.rights.update'), onPress: rights.update }} />
        : <AlertCard appeared kind="info" title={title} text={t(news.isLess ? 'specs.project.rights.less' : 'specs.project.rights.more')} main={{ label: t('specs.project.rights.close'), onPress: rights.close }} />}
    </div>,
    document.body,
  )
}
