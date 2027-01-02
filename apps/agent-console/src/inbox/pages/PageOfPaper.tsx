import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import type { Approval } from '../words.ts'

/** All that a request says stands in one paper of a scan with several: above the file stands on which page, so nobody looks for it. */
export function PageOfPaper({ view }: { view: Pick<Approval, 'papers' | 'files'> }) {
  const { t } = useTexts()
  const { papers, files } = view
  const name = files.find(({ id }) => id === papers?.file)?.name
  const [part, more] = papers?.parts ?? []
  if (!papers || papers.isMixed || !part || more || name === undefined) return null
  return <p className="mb-2 break-words">{t(part.from === part.to ? 'inbox.files.page' : 'inbox.files.pages', { from: part.from, to: part.to, name: visible(name), number: papers.documents })}</p>
}
