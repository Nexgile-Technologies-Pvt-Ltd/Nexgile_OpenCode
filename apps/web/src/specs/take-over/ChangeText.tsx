/**
 * BIG-3: a change of a page that exists, as it is read on **Take over**: each place with the words that stand there now and the words that would
 * stand there. What differs is marked, and each side says in words what it is, so that nobody needs a colour to find it.
 */
import { useTranslation } from 'react-i18next'
import type { AgentChatChange } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { ChangedWords, wordings } from '../components/ChangedWords'
import { ShellLink } from '../components/parts'
import { SPECS_LABEL, SPECS_LINK, SPECS_PANEL } from '../components/specs-styles'

const TEXT = 'min-w-0 rounded-md px-3 py-2 text-label-sm leading-6 whitespace-pre-wrap wrap-anywhere'

export function ChangeText({ changes, href, title }: { changes: readonly AgentChatChange[]; /** The page as it is now. */ href: string | null; title: string }) {
  const { t } = useTranslation()
  return (
    <section aria-label={t('specs.takeOver.change.label', { title })} className={`${SPECS_PANEL} min-w-0 px-4 sm:px-5`} data-page-changes={changes.length}>
      <ol className="divide-y divide-border">
        {changes.map((change, i) => {
          const words = wordings(change.find, change.replace)
          return (
            <li key={i} className="flex min-w-0 flex-col gap-2 py-4" data-page-change={i + 1}>
              <h3 className="text-label-sm font-semibold">{t('specs.takeOver.change.place', { n: formatNumber(i + 1), of: formatNumber(changes.length) })}</h3>
              <div className="grid min-w-0 grid-cols-1 gap-3 @3xl:grid-cols-2">
                <div className="flex min-w-0 flex-col gap-1">
                  <p className={SPECS_LABEL}>{t('specs.takeOver.change.now')}</p>
                  <p className={`${TEXT} bg-foreground/[0.04]`} dir="auto" data-change-now=""><ChangedWords parts={words.before} removed /></p>
                </div>
                <div className="flex min-w-0 flex-col gap-1">
                  <p className={SPECS_LABEL}>{t('specs.takeOver.change.then')}</p>
                  {change.replace.trim() === '' ? (
                    <p className={`${TEXT} text-foreground/70`} data-change-then="">{t('specs.takeOver.change.takenOut')}</p>
                  ) : (
                    <p className={`${TEXT} bg-accent/10`} dir="auto" data-change-then=""><ChangedWords parts={words.after} /></p>
                  )}
                </div>
              </div>
            </li>
          )
        })}
      </ol>
      {href && <p className="border-t border-border py-3 text-label-sm"><ShellLink href={href} className={`${SPECS_LINK} text-accent`}>{t('specs.takeOver.change.openNow')}</ShellLink></p>}
    </section>
  )
}
