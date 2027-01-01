/** Trying what an agent gets from its memory (docs/agents/memory.md, "Trying what an agent gets"). */
import { MemoryTabs } from '../../kept/pages/MemoryTabs.tsx'
import type { AreaOfMe } from '../../pages/index.ts'
import { useTexts } from '../../state/console.tsx'
import { Page } from '../../ui/Page.tsx'
import { Tester } from './Tester.tsx'

export function TryPage({ area }: { area: AreaOfMe }) {
  const { t } = useTexts()
  return (
    <Page title={t('memory.title')} open={t('keeps.parts.try')}>
      <MemoryTabs area={area} shown="try" />
      <div className="max-w-4xl">
        <p className="mb-4 max-w-prose text-secondary">{t('memoryTry.explained')}</p>
        <Tester area={area.id} />
      </div>
    </Page>
  )
}
