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
  if (more.length > 0) return <NoSuchPage />
  if (tab !== 'document') return <BasePage key={base} area={area} me={me} id={base} tab={tab} />
  const asked = documentOf(address.query())
  return <BaseDocumentPage key={`${base} ${asked.name} ${asked.version} ${asked.from}`} area={area} me={me} base={base} {...asked} />
}
