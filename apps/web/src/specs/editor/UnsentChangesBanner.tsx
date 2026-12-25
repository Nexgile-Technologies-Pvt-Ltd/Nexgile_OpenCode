/**
 * When the server would not take the person's unsent edits (their role changed or the document was locked while edits
 * waited, or a `4409` reload), SPC-02's provider keeps the text they last saw and starts again from the server's copy.
 * This banner says so and offers **Copy my unsent text** (the clipboard gets the provider's `unsentText()`) and
 * **Dismiss** (SPC-03 step 6). `noAccess`: the person lost the document (the project archived, they were removed, the
 * spec deleted) with edits unsent; the page leaves the document once they dismiss it. `removed`: somebody else took a
 * part of the document away while the person typed in it offline, so those words are in no document.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

export type UnsentReason = 'changed' | 'noAccess' | 'removed'

const WORDS: Record<UnsentReason, string> = {
  changed: 'specs.editor.status.unsentNotSaved',
  noAccess: 'specs.editor.status.unsentNoAccess',
  removed: 'specs.editor.status.unsentRemoved',
}

export interface ClipboardLike {
  writeText(text: string): Promise<void>
}

function pageClipboard(): ClipboardLike | null {
  try {
    return typeof navigator !== 'undefined' && navigator.clipboard ? navigator.clipboard : null
  } catch {
    return null
  }
}

export function UnsentChangesBanner({ text, reason = 'changed', onDismiss, clipboard = pageClipboard() }: { text: string; reason?: UnsentReason; onDismiss: () => void; clipboard?: ClipboardLike | null }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState<'no' | 'yes' | 'failed'>('no')
  const copy = async () => {
    try {
      if (!clipboard) throw new Error('no clipboard')
      await clipboard.writeText(text)
      setCopied('yes')
    } catch {
      setCopied('failed')
    }
  }
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-foreground/[0.03] px-3 py-2 text-label-sm" data-unsent-banner={reason}>
      {/* in the narrow column beside the outline the buttons go below the words, which else stood one to a line */}
      <span className="min-w-0 flex-1 basis-64" data-unsent-words="">{t(WORDS[reason])}</span>
      <button type="button" className="rounded border border-border px-2 py-0.5" onClick={() => void copy()} data-copy-unsent="">
        {t(reason === 'removed' ? 'specs.editor.status.copyRemoved' : 'specs.editor.status.copyUnsent')}
      </button>
      <button type="button" className="rounded border border-border px-2 py-0.5" onClick={onDismiss} data-dismiss-unsent="">
        {t('specs.editor.status.dismiss')}
      </button>
      {copied !== 'no' && (
        <span role="status" className="w-full text-foreground/70" data-copy-result={copied}>
          {t(copied === 'yes' ? (reason === 'removed' ? 'specs.editor.status.copiedRemoved' : 'specs.editor.status.copied') : 'specs.editor.status.copyFailed')}
        </span>
      )}
    </div>
  )
}
