/** The sources whose system did not say in time who may read some of their documents (KBS-8). Those are left out, and nobody shall think that they are not there. */
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { quotedList } from '../words.ts'

export function NotAsked({ sources }: { sources: readonly string[] }) {
  const texts = useTexts()
  if (sources.length === 0) return null
  return (
    <div className="mb-3">
      <Notice>{texts.t('bases.notAsked', { count: sources.length, sources: quotedList(texts, sources) })}</Notice>
    </div>
  )
}
