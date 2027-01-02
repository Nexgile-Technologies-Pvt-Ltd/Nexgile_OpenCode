/**
 * `areas/<area>/memory`: what agents remember from one case for the next one. `memory/<id>`: what one of them remembers about one subject (docs/agents/memory.md).
 * `memory/waiting`: what was found worth keeping in cases and waits for a yes. `memory/me`: what is kept about whoever looks at it. `memory/unused`: what
 * nobody has used for a year. `memory/repair`: what the nightly look has found, such as two entries that say the same.
 * `memory/activity`: what was done with it lately. `memory/try`: what an agent would get for a sentence. `memory/where`: the services of other companies that could keep it, and the one that does. `memory/service`: what
 * somebody has changed in such a service, and not here.
 * `memory/values` and `memory/values/<id>`: what workflows keep from one run for the next one (docs/agents/kept-values.md).
 */
import { withLateTexts } from '../i18n/index.ts'
import { MemoryTabs } from '../kept/pages/MemoryTabs.tsx'
import type { MemoryListProps } from '../memory/pages/MemoryList.tsx'
import type { MyMemoryProps } from '../memory/pages/MyMemory.tsx'
import { ProgramCards } from '../memory/pages/ProgramCards.tsx'
import { WhereKept } from '../memory/pages/WhereKept.tsx'
import { OpenPage } from '../shell/OpenPage.tsx'
import { useWhileOff } from '../shell/while-off.tsx'
import { areaPath } from '../state/address.ts'
import { type AreaOfMe, type ConsolePageProps, isHere, maySee } from './index.ts'

// the list and what stands behind it come when somebody opens them: a start with one of these pages has to stay small
const LIST = { path: 'memory/list', load: async () => (await withLateTexts(import('../memory/pages/MemoryList.tsx'), 'agents.list', 'changes', 'documents', 'files', 'inbox.field', 'inbox.files', 'inbox.values', 'keeps', 'memories', 'memories.owners', 'memory', 'memoryRepair', 'memoryService', 'memoryTry', 'oldKinds', 'runs.list', 'setting', 'settingsOff')).MemoryList }
const MINE = { path: 'memory/mine', load: async () => (await withLateTexts(import('../memory/pages/MyMemory.tsx'), 'agents.list', 'documents', 'files', 'inbox.files', 'inbox.values', 'memories', 'memories.owners', 'memory')).MyMemory }
const WAITING = { path: 'memory/waiting', load: async () => (await withLateTexts(import('../memory/pages/WaitingPage.tsx'), 'agents.list', 'documents', 'files', 'inbox.files', 'inbox.values', 'keeps', 'memories', 'memories.owners', 'memory', 'runs.list')).WaitingPage }
const UNUSED = { path: 'memory/unused', load: async () => (await withLateTexts(import('../memory/pages/UnusedPage.tsx'), 'agents.list', 'documents', 'files', 'inbox.files', 'inbox.values', 'memories', 'memories.owners', 'memory')).UnusedPage }
const REPAIR = { path: 'memory/repair', load: async () => (await withLateTexts(import('../memory/pages/RepairPage.tsx'), 'agents.list', 'documents', 'files', 'inbox.files', 'inbox.values', 'keeps', 'memories', 'memories.owners', 'memory', 'memoryRepair')).RepairPage }
const ACTIVITY = { path: 'memory/activity', load: async () => (await withLateTexts(import('../memory/pages/ActivityPage.tsx'), 'agents.list', 'files', 'inbox.files', 'inbox.values', 'keeps', 'memories', 'memories.owners', 'memory', 'memoryCalls', 'runs.list')).ActivityPage }
const TRY = { path: 'memory/try', load: async () => (await withLateTexts(import('../memory/pages/TryPage.tsx'), 'files', 'inbox.files', 'inbox.values', 'keeps', 'memories', 'memories.owners', 'memory', 'memoryTry')).TryPage }
const ONE = { path: 'memory/one', load: async () => (await withLateTexts(import('../memory/pages/MemoryPage.tsx'), 'documents', 'files', 'inbox.files', 'inbox.values', 'memories', 'memories.owners', 'memory')).MemoryPage }
const WHERE = { path: 'memory/where', load: async () => (await withLateTexts(import('../memory/pages/WherePage.tsx'), 'changes', 'documents', 'files', 'inbox.files', 'inbox.values', 'memories', 'memories.owners', 'memory', 'memoryService', 'memoryService.join', 'setting', 'settingsOff')).WherePage }
const DIFFERENCES = { path: 'memory/service', load: async () => (await withLateTexts(import('../memory/pages/ServiceDifferences.tsx'), 'agents.list', 'changes', 'documents', 'files', 'inbox.files', 'inbox.values', 'memories', 'memories.owners', 'memory', 'memoryService')).ServiceDifferences }
const KEPT = { path: 'memory/values', load: async () => (await withLateTexts(import('../kept/pages/KeptList.tsx'), 'agents.list', 'inbox.values', 'keeps', 'memories', 'memory', 'runs.list')).KeptList }
const ONE_KEPT = { path: 'memory/value', load: async () => (await withLateTexts(import('../kept/pages/KeptPage.tsx'), 'documents', 'files', 'inbox.field', 'inbox.files', 'inbox.values', 'keeps', 'memory', 'sending', 'starts.form')).KeptPage }

/** Below the page, and there with the part "More for the memory" alone. Anything else there is the id of what an agent remembers. */
const OF_PART = ['activity', 'me', 'repair', 'service', 'try', 'unused', 'values', 'waiting', 'where']

export function Memory({ area, me, rest: [id, kept] }: ConsolePageProps) {
  const hasParts = isHere({ feature: 'memory' }, area)
  const whileOff = useWhileOff(hasParts)
  const isLooking = maySee({ needs: 'memory.list' }, area.roles)
  // an administrator connects the service, and needs no right to read what agents remember
  const isConnecting = hasParts && maySee({ needs: 'memory.service' }, area.roles)
  if (!hasParts && id !== undefined && OF_PART.includes(id)) return whileOff
  if (id === 'where' && isConnecting) return <OpenPage<{ area: AreaOfMe }> page={WHERE} area={area} />
  // whoever does not look after the area has here what is about themselves
  if (hasParts && (id === 'me' || !isLooking)) return <OpenPage<MyMemoryProps> page={MINE} area={area} me={me} path={areaPath(area.id, 'memory', 'me')}>{isLooking ? <MemoryTabs area={area} shown="me" /> : isConnecting && <ForSettingUp area={area} />}</OpenPage>
  if (id === undefined) return <OpenPage<MemoryListProps> page={LIST} area={area} me={me} />
  if (hasParts && id === 'waiting') return <OpenPage<{ area: AreaOfMe }> page={WAITING} area={area} />
  if (hasParts && id === 'unused') return <OpenPage<{ area: AreaOfMe }> page={UNUSED} area={area} />
  if (hasParts && id === 'repair') return <OpenPage<{ area: AreaOfMe }> page={REPAIR} area={area} />
  if (hasParts && id === 'activity') return <OpenPage<{ area: AreaOfMe }> page={ACTIVITY} area={area} />
  if (hasParts && id === 'try') return <OpenPage<{ area: AreaOfMe }> page={TRY} area={area} />
  if (hasParts && id === 'service') return <OpenPage<{ area: AreaOfMe }> page={DIFFERENCES} area={area} />
  if (id !== 'values') return <OpenPage<{ area: AreaOfMe; id: string }> key={id} page={ONE} area={area} id={id} />
  return kept === undefined ? <OpenPage<{ area: AreaOfMe }> page={KEPT} area={area} /> : <OpenPage<{ area: AreaOfMe; id: string }> key={kept} page={ONE_KEPT} area={area} id={kept} />
}

/** What an administrator has to do with the memory: where it is kept, and which programs write into it. */
const ForSettingUp = ({ area }: { area: AreaOfMe }) => (
  <div className="mb-6 grid items-start gap-4 md:grid-cols-2">
    <WhereKept area={area} />
    <div className="min-w-0 space-y-4">
      <ProgramCards area={area} />
    </div>
  </div>
)
