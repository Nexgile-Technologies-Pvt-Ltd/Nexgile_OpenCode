/** The parts of the page Memory: what agents remember, and what workflows keep. The second one is there where the area has it. */
import { type AreaOfMe, isHere } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { Tabs } from '../../ui/Tabs.tsx'

export function MemoryTabs({ area, isOfWorkflows = false }: { area: AreaOfMe; isOfWorkflows?: boolean }) {
  const { t } = useTexts()
  if (!isHere({ feature: 'memory' }, area)) return null
  return (
    <Tabs
      label={t('keeps.parts')}
      tabs={[
        { to: areaPath(area.id, 'memory'), name: t('keeps.parts.agents'), isShown: !isOfWorkflows },
        { to: areaPath(area.id, 'memory', 'values'), name: t('keeps.title'), isShown: isOfWorkflows },
      ]}
    />
  )
}
