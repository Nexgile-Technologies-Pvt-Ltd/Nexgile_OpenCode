/** The button "Use your own values". The form behind it comes when somebody presses it. */
import { useId, useState } from 'react'
import type { CodeFacts } from '@nexgile/agent-spec/program-code'
import { withLateTexts } from '../../i18n/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import type { Chosen } from '../chosen.ts'
import { hasOwnValues, type Own } from '../own-values.ts'

const FORM = { path: 'ready-code/values', load: async () => (await withLateTexts(import('./ValuesForm.tsx'), 'readyCode', 'sending', 'starts.form')).ValuesForm }

export function OwnValues({ own, facts, way }: { own: Own; facts: CodeFacts; way: Chosen['way'] }) {
  const { t } = useTexts()
  const id = useId()
  const [isOpen, setOpen] = useState(false)
  if (!hasOwnValues(facts, way)) return null
  return (
    <div className="space-y-3">
      <Button aria-expanded={isOpen} aria-controls={isOpen ? id : undefined} onClick={() => setOpen(!isOpen)}>{t(isOpen ? 'readyCode.own.close' : 'readyCode.own')}</Button>
      {isOpen && (
        <section id={id} aria-label={t('readyCode.own')} className="space-y-4 rounded-md border bg-paper p-3">
          <OpenPage page={FORM} own={own} facts={facts} way={way} />
        </section>
      )}
    </div>
  )
}
