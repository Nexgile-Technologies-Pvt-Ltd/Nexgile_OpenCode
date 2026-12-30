/** The knowledge bases of an area, one of them in its parts, and one document in one of its versions (docs/agents/knowledge-bases.md). */
import { withLateTexts } from '../i18n/index.ts'
import { documentOf, FACT_PARTS } from '../knowledge/address.ts'
import { BaseList } from '../knowledge/pages/BaseList.tsx'
import { BasePage } from '../knowledge/pages/BasePage.tsx'
import { NoSuchPage } from '../shell/NoSuchPage.tsx'
import { OpenPage } from '../shell/OpenPage.tsx'
import { useConsole, usePlace } from '../state/console.tsx'
import { type ConsolePageProps, isHere } from './index.ts'

const DOCUMENT = { path: 'knowledge-bases/document', load: async () => (await withLateTexts(import('../knowledge/pages/BaseDocumentPage.tsx'), 'bases', 'documents', 'inbox.problem', 'inside', 'sending', 'starts.form')).BaseDocumentPage }

const INDEX = { path: 'knowledge-bases/index', load: async () => (await withLateTexts(import('../knowledge/pages/ConnectIndex.tsx'), 'bases', 'bases.index', 'changes', 'setting')).ConnectIndex }

/** What can stand behind the name of a tab: what belongs to the facts, the questions whose answer is known or one measurement, and one source or the form for another one. */
const PARTS: Readonly<Record<string, RegExp>> = { facts: new RegExp(`^(?:${FACT_PARTS.join('|')})$`), test: /^(?:questions|[1-9]\d{0,8})$/, sources: /^(?:new|[0-9a-f-]{36})$/ }

export function KnowledgeBases({ area, me: { id: me }, rest }: ConsolePageProps) {
  const { address } = useConsole()
  usePlace()
  const [base, tab = '', ...more] = rest
  if (base === undefined) return <BaseList area={area} me={me} />
  if (more.length > 1 || (more[0] !== undefined && !PARTS[tab]?.test(more[0]))) return <NoSuchPage />
  if (tab === 'facts' && !isHere({ feature: 'knowledge_facts' }, area)) return <NoSuchPage />
  if (tab === 'index' && more.length === 0 && isHere({ feature: 'outside_index' }, area)) return <OpenPage page={INDEX} key={base} area={area} me={me} base={base} />
  if (tab !== 'document') return <BasePage key={base} area={area} me={me} id={base} tab={tab} part={more[0] ?? ''} />
  const asked = documentOf(address.query())
  return <OpenPage page={DOCUMENT} key={`${base} ${asked.name} ${asked.version} ${asked.from} ${asked.part}`} area={area} me={me} base={base} {...asked} />
}
