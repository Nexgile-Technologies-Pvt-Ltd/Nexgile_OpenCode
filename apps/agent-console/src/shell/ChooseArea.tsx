/** For whoever works in several areas and has not been in one here yet, and for an address of an area that is not there for them. */
import type { AreaOfMe } from '../pages/index.ts'
import { useTexts } from '../state/console.tsx'
import { AsWhom } from '../ui/AsWhom.tsx'
import { Page } from '../ui/Page.tsx'
import { AreaList } from './AreaList.tsx'
import { homeOf } from './areas.ts'

export function ChooseArea({ areas, isUnknown }: { areas: readonly AreaOfMe[]; isUnknown: boolean }) {
  const { t } = useTexts()
  return (
    <Page title={t(isUnknown ? 'shell.noSuchArea' : 'shell.chooseArea')}>
      {isUnknown && <div className="mb-4"><AsWhom /></div>}
      <div className="max-w-prose">
        <AreaList areas={areas} pathOf={homeOf} />
      </div>
    </Page>
  )
}
