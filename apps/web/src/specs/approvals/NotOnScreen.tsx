/**
 * What of a text was never on the screen of whoever is about to approve it (`on-screen.ts`), in the Approve dialog: the headings, the first ones by name, and a press goes there. Where the document itself was
 * never opened in this tab, a link to it. Nothing is said to somebody who approved an earlier text: the dialog shows them what changed since.
 */
import { useTranslation } from 'react-i18next'
import { formatNumber } from '../../format'
import { ShellLink } from '../../shell/ShellLink'
import { SPECS_LINK as LINK } from '../components/specs-styles'
import { revealHeading, type OnScreen } from './on-screen'

/** So many stand there by name; the rest are counted. */
const NAMED = 3

export function NotOnScreen({ seen, documentId, file, href, onLeave }: { /** Null: the document was not opened in this tab. */ seen: OnScreen | null; documentId: string; file: string; href: string; /** Closes the dialog. */ onLeave(): void }) {
  const { t } = useTranslation()
  if (seen === null) {
    return (
      <li data-approve-unopened="">
        {t('specs.approvals.approve.unopened', { file })} <ShellLink href={href} className={LINK}>{t('specs.approvals.actions.openFile', { file })}</ShellLink>
      </li>
    )
  }
  if (seen.away.length === 0) return null
  return (
    <li className="flex min-w-0 flex-col gap-1" data-approve-away={seen.away.length}>
      <p>{t('specs.approvals.approve.away', { count: seen.away.length, number: formatNumber(seen.away.length), all: formatNumber(seen.all) })}</p>
      <ul className="flex min-w-0 flex-col gap-1 ps-3">
        {seen.away.slice(0, NAMED).map(({ key, text }) => (
          <li key={key} className="min-w-0">
            <button
              type="button" className={`${LINK} min-h-6 text-start wrap-anywhere pointer-coarse:min-h-11`} data-approve-goes-to-heading=""
              onClick={() => {
                onLeave()
                // the dialog gives the focus back as it goes; the place in the text gets it after that
                setTimeout(() => revealHeading(documentId, key))
              }}
            >
              {text}
            </button>
          </li>
        ))}
      </ul>
    </li>
  )
}
