/**
 * `areas/<area>/pages`: the documents with which agents may decide. `pages/<connection>/<number>`: one of them, its text, and the word of its
 * owner; emails point to the list. `pages/answers`: what owners have said when two of them disagreed (docs/agents/knowledge.md).
 */
import { AnswerList } from '../documents/pages/AnswerList.tsx'
import { DocumentList } from '../documents/pages/DocumentList.tsx'
import { DocumentPage } from '../documents/pages/DocumentPage.tsx'
import type { ConsolePageProps } from './index.ts'

export function Documents({ area: { id: area }, rest }: ConsolePageProps) {
  const [connection, page] = rest
  if (connection !== undefined && page !== undefined) return <DocumentPage key={rest.join(' ')} area={area} connection={connection} page={page} />
  return connection === 'answers' ? <AnswerList area={area} /> : <DocumentList area={area} />
}
