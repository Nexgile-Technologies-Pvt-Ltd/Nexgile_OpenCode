/**
 * What a person can do with an answer next: keep it, or go on with it in another part of the product. The app says where an
 * answer can go (`AnswerHandoffsContext`); without that, as on the desktop, nothing is shown. The buttons stand under the
 * newest answer only, and only when there is something to go on with: a greeting is no start of anything. Under an answer whose
 * statements name the words of a document they come from, a line says that they can be chosen (`PassageHint`).
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { BookmarkPlus } from 'lucide-react'
import { namesPassages, withoutPassages } from '../../lib/passage'

export interface AnswerHandoff {
  id: string
  label: string
  icon: React.ReactNode
  run(text: string): void
}

export const AnswerHandoffsContext = React.createContext<readonly AnswerHandoff[]>([])

/** So long is an answer that says something to go on with. */
export const HANDOFF_CHARS = 280

const BUTTON = 'motion-press inline-flex min-h-9 items-center gap-2 rounded-lg border border-control bg-raised px-3 py-1.5 text-label font-medium text-foreground hover:bg-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-secondary'

export function NextSteps({ text, onSave }: { text: string; onSave?: (() => void) | undefined }) {
  const { t } = useTranslation()
  const handoffs = React.useContext(AnswerHandoffsContext)
  if (handoffs.length === 0 || text.trim().length < HANDOFF_CHARS) return null
  return (
    <div role="group" aria-label={t('chat.nextSteps')} className="flex min-w-0 flex-wrap gap-2 pt-1" data-next-steps="">
      {onSave && <button type="button" onClick={onSave} className={BUTTON} data-next-step="save"><BookmarkPlus aria-hidden />{t('artifacts.save.action')}</button>}
      {handoffs.map(({ id, label, icon, run }) => <button key={id} type="button" onClick={() => run(withoutPassages(text))} className={BUTTON} data-next-step={id}>{icon}{label}</button>)}
    </div>
  )
}

export function PassageHint({ text }: { text: string }) {
  const { t } = useTranslation()
  if (!namesPassages(text)) return null
  return <p className="pt-1 text-label-sm text-secondary" data-passage-hint="">{t('chat.source.hint')}</p>
}
