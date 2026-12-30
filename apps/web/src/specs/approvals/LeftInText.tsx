/**
 * QAL-1: what the checks still find in a text that somebody is about to approve: errors, such as a task that names a requirement that is
 * not there, and places of the template that nobody wrote (`<What is being built…>`). Both are underlined in the text, and whoever pressed
 * Approve at the end of a review did not see them. They keep nobody from approving; a press on one closes the dialog and goes there.
 * Said of the open document only, whose checks ran in this browser: nothing while they run, and nothing when they could not.
 */
import { useTranslation } from 'react-i18next'
import { SPEC_PLACEHOLDER } from '@nexgile/spec-model/placeholders'
import { formatNumber } from '../../format'
import { checksStore, type ChecksView, type ShownFinding } from '../checks/store'
import { SPECS_LINK as LINK } from '../components/specs-styles'

/** So many errors stand there by name; the rest are counted. */
const NAMED = 3

export interface TextLeft {
  errors: readonly ShownFinding[]
  blanks: readonly ShownFinding[]
}

export function leftInText(view: Pick<ChecksView, 'status' | 'kind' | 'findings'>): TextLeft | null {
  if (view.status !== 'ready') return null
  const own = view.findings.filter((finding) => finding.file === view.kind)
  const left = { errors: own.filter((finding) => finding.severity === 'error'), blanks: own.filter((finding) => finding.code === SPEC_PLACEHOLDER) }
  return left.errors.length + left.blanks.length > 0 ? left : null
}

/** The lines of the dialog's list. Without `documentId` nothing can be pressed. */
export function LeftInText({ left, documentId, onLeave }: { left: TextLeft; documentId: string | null; /** Closes the dialog. */ onLeave?: (() => void) | undefined }) {
  const { t } = useTranslation()
  const at = (finding: ShownFinding, words: string) =>
    documentId && onLeave ? (
      <button
        type="button" className={`${LINK} min-h-6 text-start wrap-anywhere pointer-coarse:min-h-11`} data-approve-goes-to={finding.code}
        onClick={() => {
          onLeave()
          // the dialog gives the focus back as it goes; the place in the text gets it after that
          setTimeout(() => checksStore.reveal(documentId, finding.id))
        }}
      >
        {words}
      </button>
    ) : <span className="wrap-anywhere">{words}</span>
  const first = left.blanks[0]
  return (
    <>
      {left.errors.length > 0 && (
        <li className="flex min-w-0 flex-col gap-1" data-approve-errors={left.errors.length}>
          <p>{t('specs.approvals.approve.errors', { count: left.errors.length, number: formatNumber(left.errors.length) })}</p>
          <ul className="flex min-w-0 flex-col gap-1 ps-3">
            {left.errors.slice(0, NAMED).map((finding) => <li key={finding.id} className="min-w-0">{at(finding, finding.text)}</li>)}
          </ul>
        </li>
      )}
      {first && (
        <li className="flex min-w-0 flex-col gap-1" data-approve-blanks={left.blanks.length}>
          <p>{t('specs.approvals.approve.blanks', { count: left.blanks.length, number: formatNumber(left.blanks.length) })}</p>
          <p className="min-w-0 ps-3">{at(first, String(first.values?.placeholder ?? first.text))}</p>
        </li>
      )}
    </>
  )
}
