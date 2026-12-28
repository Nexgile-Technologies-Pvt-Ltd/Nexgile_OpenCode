/** `areas/<area>/knowledge-bases/<base>/document?name=…&version=3`: one document of a knowledge base (docs/agents/knowledge-bases.md). The other pages of a base come with #1996. */
import { BaseDocumentPage, documentOf } from '../knowledge/pages/BaseDocumentPage.tsx'
import { NoSuchPage } from '../shell/NoSuchPage.tsx'
import { useConsole } from '../state/console.tsx'
import type { ConsolePageProps } from './index.ts'

export function KnowledgeBases({ area: { id: area }, rest }: ConsolePageProps) {
  const { address } = useConsole()
  const [base, what] = rest
  if (base === undefined || what !== 'document') return <NoSuchPage />
  const asked = documentOf(address.query())
  return <BaseDocumentPage key={`${base} ${asked.name} ${asked.version}`} area={area} base={base} {...asked} />
}
