/** Ten in a row got their yes faster than somebody can read one. Only the person who did it hears that. */
import { areaPath } from '../../state/address.ts'
import { maySee } from '../../pages/index.ts'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Said } from '../../ui/Voice.tsx'
import type { InboxPlace } from './parts.tsx'

export function TooFast({ area }: Pick<InboxPlace, 'area'>) {
  const { t } = useTexts()
  return (
    <Said isAnswer>
      <Notice title={t('inbox.fast')}>
        <p>{t('inbox.fast.more')}</p>
        {maySee({ needs: 'approvals.asked_often' }, area.roles) && (
          <p className="mt-2">
            <Link to={areaPath(area.id, 'inbox', 'asked-often')} className="underline underline-offset-2">{t('inbox.list.often')}</Link>
          </p>
        )}
        <p className="mt-2">{t('inbox.fast.nobody')}</p>
      </Notice>
    </Said>
  )
}
