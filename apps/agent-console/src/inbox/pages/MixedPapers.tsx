/** In the scan of a pile, several papers lie one behind the other: out of which of them the values of a request are (docs/agents/files.md#several-documents-in-one-scan). */
import { nameOf, wayOf } from '@nexgile/agent-spec/values'
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import type { Approval } from '../words.ts'

/** More is a list of payments, and whoever decides reads it there. */
const MOST_FIELDS = 12

/** The amount is out of one of them and the account out of another. */
export function MixedPapers({ view }: { view: Pick<Approval, 'papers' | 'files' | 'inputFields' | 'agent'> }) {
  const { t, language } = useTexts()
  const { papers, files, inputFields, agent } = view
  if (!papers?.isMixed) return null
  const name = files.find(({ id }) => id === papers.file)?.name
  const list = new Intl.ListFormat(language, { type: 'unit' })
  return (
    <Notice title={t('inbox.far.papers')}>
      <p className="break-words">{t(name === undefined ? 'inbox.far.papers.scan' : 'inbox.far.papers.file', { name: visible(name ?? ''), number: papers.documents, parts: papers.parts.length })}</p>
      <ul className="list-disc ps-5">
        {papers.parts.map(({ from, to, fields }) => {
          const names = [...new Set(fields.map((way) => visible(nameOf(wayOf(way), inputFields))))]
          return <li key={from} className="break-words">{t(from === to ? 'inbox.far.papers.page' : 'inbox.far.papers.pages', { from, to, fields: `${list.format(names.slice(0, MOST_FIELDS))}${names.length > MOST_FIELDS ? ' …' : ''}` })}</li>
        })}
      </ul>
      <p>{t(agent === null ? 'inbox.far.papers.step' : 'inbox.far.papers.agent')}</p>
    </Notice>
  )
}
