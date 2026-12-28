/** The knowledge bases of an area, one of them in its parts, and one document in one of its versions (docs/agents/knowledge-bases.md). */
import { documentOf } from '../knowledge/address.ts'
import { BaseDocumentPage } from '../knowledge/pages/BaseDocumentPage.tsx'
import { BaseList } from '../knowledge/pages/BaseList.tsx'
import { BasePage } from '../knowledge/pages/BasePage.tsx'
import { NoSuchPage } from '../shell/NoSuchPage.tsx'
import { useConsole, usePlace } from '../state/console.tsx'
import type { ConsolePageProps } from './index.ts'

export function KnowledgeBases({ area, me: { id: me }, rest }: ConsolePageProps) {
  const { address } = useConsole()
  usePlace()
  const [base, tab = '', ...more] = rest
  if (base === undefined) return <BaseList area={area} me={me} />
  // the questions whose answer is known, and one measurement
  if (more.length > (tab === 'test' ? 1 : 0) || (more[0] !== undefined && more[0] !== 'questions' && !/^[1-9]\d{0,8}$/.test(more[0]))) return <NoSuchPage />
  if (tab !== 'document') return <BasePage key={base} area={area} me={me} id={base} tab={tab} part={more[0] ?? ''} />
  const asked = documentOf(address.query())
  return <BaseDocumentPage key={`${base} ${asked.name} ${asked.version} ${asked.from}`} area={area} me={me} base={base} {...asked} />
}
