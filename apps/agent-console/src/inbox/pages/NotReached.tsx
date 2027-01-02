/** Whom no email about an approval or a question reaches. They see it only when they open their inbox, so whoever reads this may have to tell them. */
import { mayOpen, PAGES } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Said } from '../../ui/Voice.tsx'
import type { Approval } from '../words.ts'
import type { InboxPlace } from './parts.tsx'

export interface NotReachedProps {
  area: InboxPlace['area']
  people: Approval['notReached']
}

export function NotReached({ area, people }: NotReachedProps) {
  const { t, language } = useTexts()
  const others = people.filter(({ isYou }) => !isYou).map(({ name }) => visible(name))
  const toProblems = PAGES.some((page) => page.path === 'problems' && mayOpen(page, area))
  return (
    <Said isAside className="space-y-3 empty:hidden">
      {people.some(({ isYou }) => isYou) && <Notice kind="bad" title={t('inbox.notReached.you')}>{t('inbox.notReached.you.more')}</Notice>}
      {others.length > 0 && (
        <Notice kind="bad" title={t('inbox.notReached', { who: new Intl.ListFormat(language, { type: 'disjunction' }).format(others) })}>
          <p>{t('inbox.notReached.more')}</p>
          {toProblems && (
            <Link to={areaPath(area.id, 'problems')} className="font-medium underline underline-offset-2">
              {t('inbox.notReached.go')}
            </Link>
          )}
        </Notice>
      )}
    </Said>
  )
}
