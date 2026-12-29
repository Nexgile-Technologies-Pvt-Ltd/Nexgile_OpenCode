/** Before somebody keeps other settings of a base: how many of its known questions find their right part with them, and how many with those of now. So a worse search is seen before anybody has it. */
import { useAnswer, useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import type { Settings } from '../searching.ts'
import { measuredBeside } from '../testing.ts'
import type { OneBase } from '../words.ts'

export function AsMeasured({ area, base, now, wanted }: { area: string; base: OneBase; now: Settings; wanted: Settings }) {
  const { t } = useTexts()
  const { data } = useAnswer('knowledge_bases.measured', { params: { area, base: base.id } })
  const said = data ? measuredBeside(data, { now, wanted }) : null
  if (said === null) return null
  if (said === 'not_yet') return <p className="text-label">{t('bases.how.keep.notMeasured')}</p>
  const numbers = t('bases.how.keep.measured', { version: said.version, number: said.wanted, count: said.counted, now: said.now })
  return said.wanted < said.now ? <Notice kind="bad" title={t('bases.how.keep.worse')}>{numbers}</Notice> : <p className="text-label">{numbers}</p>
}
