/**
 * `web.legal.updated` (OPS-14): for 30 days after a new version of the terms, acceptable use policy or privacy notice
 * that needs no new acceptance, a signed-in person who accepted an earlier version sees a line above the page with a link
 * to each changed document. `legal.required` says which (`updated`), once per signed-in person and tab. Closing it
 * hides those versions in this browser (`nexgile.web.legalUpdated.v1`, a list of `<document>@<version>`, which holds no
 * workspace data and stays after sign-out).
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { LegalRequirement } from '@nexgile/platform-client'
import { platform } from '../shell/platform'
import { useKnownSession } from '../shell/session'
import { LEGAL_LINK_LABELS } from './links'
import { dismiss, readDismissed, stillToShow } from './updated'

function browserStorage(): Storage | null {
  try {
    // eslint-disable-next-line craft-agent/no-localstorage -- the web app keeps its per-browser choices here (WEB-02); it has no preferences file
    return window.localStorage
  } catch {
    return null
  }
}

/** One `legal.required` per signed-in person and tab. */
const asked = new Map<string, Promise<LegalRequirement[]>>()

export function UpdatedBanner() {
  const { t } = useTranslation()
  const snap = useKnownSession()
  const userId = snap.state === 'signed-in' ? snap.session?.user.id : undefined
  const [items, setItems] = useState<LegalRequirement[]>([])

  useEffect(() => {
    if (!userId) {
      setItems([])
      return
    }
    let current = true
    let answer = asked.get(userId)
    if (!answer) {
      answer = platform.call('legal.required', {}).then((result) => result.updated, () => [])
      asked.set(userId, answer)
    }
    void answer.then((updated) => {
      if (current) setItems(stillToShow(updated, readDismissed(browserStorage())))
    })
    return () => {
      current = false
    }
  }, [userId])

  if (items.length === 0) return null
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border/50 bg-foreground/[0.03] px-4 py-2 text-label-sm" data-legal-updated="">
      <span>{t('web.legal.updated')}</span>
      <ul className="flex flex-wrap gap-x-3">
        {items.map((item) => (
          <li key={item.document}>
            <a href={item.url} className="text-accent underline underline-offset-4">{t(LEGAL_LINK_LABELS[item.document])}</a>
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="ml-auto rounded-md px-2 py-0.5 text-foreground/70 hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        onClick={() => {
          dismiss(browserStorage(), items)
          setItems([])
        }}
      >
        {t('web.legal.updatedDismiss')}
      </button>
    </div>
  )
}
