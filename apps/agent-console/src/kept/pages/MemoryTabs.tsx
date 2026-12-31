/** The parts of the page Memory: what agents remember, what is to be repaired in it, what was done with it lately, what an agent would get from it, what waits for a yes, what is about whoever looks, and what workflows keep. The others are there where the area has them. */
import { openIn } from '../../memory/findings.ts'
import { type AreaOfMe, isHere } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { Tabs } from '../../ui/Tabs.tsx'

export interface MemoryTabsProps {
  area: AreaOfMe
  shown: 'all' | 'repair' | 'activity' | 'try' | 'waiting' | 'me' | 'values'
}

export const MemoryTabs = (props: MemoryTabsProps) => isHere({ feature: 'memory' }, props.area) && <Parts {...props} />

function Parts({ area, shown }: MemoryTabsProps) {
  const { t } = useTexts()
  const health = useAnswer('memory.health', { params: { area: area.id } }).data
  const toRepair = health ? openIn(health) : 0
  const count = useAnswer('memory.proposals', { params: { area: area.id } }).data?.count ?? 0
  return (
    <Tabs
      label={t('keeps.parts')}
      tabs={[
        { to: areaPath(area.id, 'memory'), name: t('keeps.parts.agents'), isShown: shown === 'all' },
        { to: areaPath(area.id, 'memory', 'repair'), name: toRepair > 0 ? t('keeps.parts.repair.count', { count: toRepair }) : t('keeps.parts.repair'), isShown: shown === 'repair' },
        { to: areaPath(area.id, 'memory', 'activity'), name: t('keeps.parts.activity'), isShown: shown === 'activity' },
        { to: areaPath(area.id, 'memory', 'try'), name: t('keeps.parts.try'), isShown: shown === 'try' },
        { to: areaPath(area.id, 'memory', 'waiting'), name: count > 0 ? t('memories.waits.tab', { count }) : t('memories.waits.title'), isShown: shown === 'waiting' },
        { to: areaPath(area.id, 'memory', 'me'), name: t('memories.title'), isShown: shown === 'me' },
        { to: areaPath(area.id, 'memory', 'values'), name: t('keeps.title'), isShown: shown === 'values' },
      ]}
    />
  )
}
