/**
 * Under the refusal of a suggestion that needs an accepted change request (SCP-3): the way to the form of one, with
 * those suggestions in it. Nothing for any other sentence.
 */
import { useTranslation } from 'react-i18next'
import { ShellLink } from '../components/parts'
import { newChangePath, projectOfPath } from '../paths'
import { SUGGESTION_ERROR_KEYS } from '../suggestions/errors'

/** More of them would make an address too long: the form then takes everything that waits in the document. */
const NAMED = 20

export const asksForRequest = (errorKey: string | null): boolean => errorKey === SUGGESTION_ERROR_KEYS.change_request_required

export function WriteRequestLink({ errorKey, suggestionIds, documentId }: { errorKey: string | null; suggestionIds: readonly string[]; documentId: string }) {
  const { t } = useTranslation()
  const at = typeof window === 'undefined' ? null : projectOfPath(window.location.pathname)
  if (!asksForRequest(errorKey) || !at || suggestionIds.length === 0) return null
  const href = newChangePath(at.orgSlug, at.key, suggestionIds.length > NAMED ? { documentId } : { suggestionIds })
  return (
    <ShellLink href={href} className="w-fit rounded-sm text-label-sm font-medium text-foreground underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-suggestion-new-request="">
      {t('specs.changes.reopen.write')}
    </ShellLink>
  )
}
