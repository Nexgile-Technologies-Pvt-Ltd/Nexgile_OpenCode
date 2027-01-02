/** For whoever works in several areas and has not been in one here yet, and for an address of an area that is not there for them. */
import type { AreaOfMe } from '../pages/index.ts'
import { useTexts } from '../state/console.tsx'
import { AsWhom } from '../ui/AsWhom.tsx'
import { visible } from '../ui/outside.ts'
import { Page } from '../ui/Page.tsx'
import { AreaList } from './AreaList.tsx'
import { homeOf } from './areas.ts'

export function ChooseArea({ areas, isUnknown = false, lost }: { areas: readonly AreaOfMe[]; isUnknown?: boolean; /** They had a role there until a moment ago. */ lost?: string }) {
  const { t } = useTexts()
  return (
    <Page title={lost !== undefined ? t('shell.areas.lost', { area: visible(lost) }) : t(isUnknown ? 'shell.noSuchArea' : 'shell.chooseArea')}>
      {lost !== undefined && <p className="mb-4 max-w-prose">{t('shell.areas.lost.more')}</p>}
      {isUnknown && <div className="mb-4"><AsWhom /></div>}
      <div className="max-w-prose">
        <AreaList areas={areas} pathOf={homeOf} />
      </div>
    </Page>
  )
}
