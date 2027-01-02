import { createContext, useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Eye } from 'lucide-react'
import { CopyButton } from '@nexgile/ui'
import { useLooksOnly } from '@/host'
import { ComposerNotice } from './app-shell/input/ComposerNotice'

/** In the place of a message box, for a person who reads here, but may not start or steer an agent's work: their own roles do not let them (CTL-3), or they only look at the workspace. */
export function NoStartRight({ unsent, className }: { unsent?: string; className?: string }) {
  const { t } = useTranslation()
  const looksOnly = useLooksOnly()
  if (looksOnly) return <LooksOnly unsent={unsent} className={className} />
  return (
    <>
      <ComposerNotice icon={<Eye />} actionLabel="" className={className} data-testid="no-start-right">{t('cloud.workspace.noStartRight')}</ComposerNotice>
      <UnsentText text={unsent ?? ''} />
    </>
  )
}

/** True around the chat of a thread for somebody who only looks at the workspace: there is no message box. */
export const LooksOnlyContext = createContext(false)

/** In the place of that message box. */
export function LooksOnly({ unsent, className }: { unsent?: string; className?: string }) {
  const { t } = useTranslation()
  return (
    <>
      <ComposerNotice icon={<Eye />} actionLabel="" className={className} data-testid="looks-only">{t('cloud.workspace.viewOnlyDescription')}</ComposerNotice>
      <UnsentText text={unsent ?? ''} />
    </>
  )
}

/**
 * What a person had written before their right to write here was taken away. The message box is gone, its words are not: they stand here to
 * read and to copy, and are in the box again when the right comes back.
 */
function UnsentText({ text }: { text: string }) {
  const { t } = useTranslation()
  const id = useId()
  if (!text.trim()) return null
  return (
    <section aria-labelledby={id} className="mt-2 rounded-lg border border-border px-3 py-2" data-testid="unsent-text">
      <div className="flex items-center justify-between gap-2">
        <h3 id={id} className="min-w-0 text-label-sm font-medium text-secondary">{t('cloud.workspace.unsentText')}</h3>
        <CopyButton content={text} className="pointer-coarse:size-11" />
      </div>
      <p tabIndex={0} className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words text-label text-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring">{text}</p>
    </section>
  )
}
