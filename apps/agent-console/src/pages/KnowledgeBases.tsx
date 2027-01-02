/** The knowledge bases of an area, one of them in its parts, and one document in one of its versions (docs/agents/knowledge-bases.md). */
import { withLateTexts } from '../i18n/index.ts'
import { AS_ONE, documentOf, FACT_PARTS } from '../knowledge/address.ts'
import { BasePage } from '../knowledge/pages/BasePage.tsx'
import { NoSuchPage } from '../shell/NoSuchPage.tsx'
import { OpenPage } from '../shell/OpenPage.tsx'
import { useWhileOff } from '../shell/while-off.tsx'
import { useConsole, usePlace } from '../state/console.tsx'
import { type ConsolePageProps, isHere } from './index.ts'

const LIST = { path: 'knowledge-bases/list', load: async () => (await withLateTexts(import('../knowledge/pages/BaseList.tsx'), 'bases', 'bases.form', 'files', 'inside', 'sending')).BaseList }
const DOCUMENT = { path: 'knowledge-bases/document', load: async () => (await withLateTexts(import('../knowledge/pages/BaseDocumentPage.tsx'), 'bases', 'bases.form', 'documents', 'files', 'inbox.files', 'inbox.values', 'inside', 'onPaper', 'sending')).BaseDocumentPage }

const AS_ONE_TEST = { path: 'knowledge-bases/as-one', load: async () => (await withLateTexts(import('../knowledge/pages/TestAsOne.tsx'), 'bases', 'bases.age', 'bases.known', 'bases.test', 'bases.together', 'files', 'inbox.field', 'inside', 'sending')).TestAsOne }
const AS_ONE_MEASURED = { path: 'knowledge-bases/as-one-measured', load: async () => (await withLateTexts(import('../knowledge/pages/AsOneMeasurement.tsx'), 'bases', 'bases.known', 'bases.measured', 'bases.test', 'bases.together', 'files', 'inside', 'sending')).AsOneMeasurement }

const INDEX = { path: 'knowledge-bases/index', load: async () => (await withLateTexts(import('../knowledge/pages/ConnectIndex.tsx'), 'bases', 'bases.index', 'changes', 'setting')).ConnectIndex }

/** What can stand behind the name of a tab: what belongs to the facts, the questions whose answer is known or one measurement, and one source or the form for another one. */
const PARTS: Readonly<Record<string, RegExp>> = { facts: new RegExp(`^(?:${FACT_PARTS.join('|')})$`), test: /^(?:questions|[1-9]\d{0,8})$/, sources: /^(?:new|[0-9a-f-]{36})$/ }

export function KnowledgeBases({ area, me: { id: me }, rest }: ConsolePageProps) {
  const { address } = useConsole()
  usePlace()
  const [base, tab = '', ...more] = rest
  const [hasFacts, hasIndex] = [isHere({ feature: 'knowledge_facts' }, area), isHere({ feature: 'outside_index' }, area)]
  const [whileNoFacts, whileNoIndex] = [useWhileOff(hasFacts), useWhileOff(hasIndex)]
  if (base === undefined) return <OpenPage page={LIST} area={area} me={me} />
  if (base === AS_ONE) return rest.length === 1 ? <OpenPage page={AS_ONE_TEST} area={area} me={me} /> : rest.length === 2 && /^[0-9a-f-]{36}$/.test(tab) ? <OpenPage page={AS_ONE_MEASURED} key={tab} area={area} id={tab} /> : <NoSuchPage />
  if (more.length > 1 || (more[0] !== undefined && !PARTS[tab]?.test(more[0]))) return <NoSuchPage />
  if (tab === 'facts' && !hasFacts) return whileNoFacts
  if (tab === 'index') return hasIndex ? <OpenPage page={INDEX} key={base} area={area} me={me} base={base} /> : whileNoIndex
  if (tab !== 'document') return <BasePage key={base} area={area} me={me} id={base} tab={tab} part={more[0] ?? ''} />
  const asked = documentOf(address.query())
  return <OpenPage page={DOCUMENT} key={`${base} ${asked.name} ${asked.version} ${asked.from} ${asked.part} ${asked.at}`} area={area} me={me} base={base} {...asked} />
}
