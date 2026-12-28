/** The parts of the page Memory: what agents remember, what of it is about whoever looks, and what workflows keep. The last two are there where the area has them. */
import { type AreaOfMe, isHere } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { Tabs } from '../../ui/Tabs.tsx'

export function MemoryTabs({ area, shown }: { area: AreaOfMe; shown: 'all' | 'me' | 'values' }) {
  const { t } = useTexts()
  if (!isHere({ feature: 'memory' }, area)) return null
  return (
    <Tabs
      label={t('keeps.parts')}
      tabs={[
        { to: areaPath(area.id, 'memory'), name: t('keeps.parts.agents'), isShown: shown === 'all' },
        { to: areaPath(area.id, 'memory', 'me'), name: t('memories.title'), isShown: shown === 'me' },
        { to: areaPath(area.id, 'memory', 'values'), name: t('keeps.title'), isShown: shown === 'values' },
      ]}
    />
  )
}
