/** Browser fixture of ../knowledge-search.browser.test.ts: the search of Knowledge, with a server that answers when the test says so. */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useKnowledgeSearch } from '../../use-knowledge-search'

/** What was asked: the passages, or the names in a place (`org`, the project, or the person's own). */
export interface AskedSearch {
  of: 'passages' | 'org' | 'project' | 'mine'
  words: string
}

export interface KnowledgeSearchPage {
  /** The questions that wait for an answer, in order. */
  asked: AskedSearch[]
  /** Answers the first question of this kind for these words: with these names, or not at all. */
  answer(question: AskedSearch, names: ReadonlyArray<string | { name: string; status: string }> | null): void
  show(next: { text?: string | null; ownId?: string | null }): void
  again(): void
}

const page = window as unknown as KnowledgeSearchPage
const waiting: Array<AskedSearch & { resolve(answer: unknown): void; reject(error: unknown): void }> = []
const tell = () => {
  page.asked = waiting.map(({ of, words }) => ({ of, words }))
}
tell()
page.answer = ({ of, words }, names) => {
  const at = waiting.findIndex((one) => one.of === of && one.words === words)
  const [one] = waiting.splice(at, 1)
  tell()
  const files = names?.map((file) => (typeof file === 'string' ? { id: `${of}-${file}`, name: file, status: 'ready' } : { id: `${of}-${file.name}`, ...file }))
  if (!files) one!.reject(new Error('the server did not answer'))
  else one!.resolve(of === 'passages' ? { hits: files } : { items: files, nextCursor: null })
}

const client = {
  call: (route: string, { params, query }: { params: { projectId?: string }; query: { q?: string; query?: string } }) =>
    new Promise((resolve, reject) => {
      const of = route === 'specs.knowledge.search' ? 'passages' : route === 'specs.knowledge.org.list' ? 'org' : params.projectId === 'own' ? 'mine' : 'project'
      waiting.push({ of, words: query.q ?? query.query ?? '', resolve, reject })
      tell()
    }),
} as unknown as Parameters<typeof useKnowledgeSearch>[0]

function Fixture() {
  const [{ text, ownId }, setShown] = useState<{ text: string | null; ownId: string | null }>({ text: null, ownId: 'own' })
  page.show = (next) => setShown((now) => ({ ...now, ...next }))
  const { search, again } = useKnowledgeSearch(client, 'org', 'project', ownId, text)
  page.again = again
  if (search.state !== 'done') return <output>{search.state}</output>
  return <output>{`${search.query}: ${search.hits.map(({ name }) => name).join(', ') || 'no passage'}; ${search.named.map((file) => `${file.name}${file.private ? ' (only you)' : ''}`).join(', ') || 'no name'}`}</output>
}

createRoot(document.getElementById('root')!).render(<Fixture />)
