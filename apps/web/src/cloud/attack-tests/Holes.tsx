/** What a run got in by (SCN-6): each hole with how bad it is, what it proves, the request that shows it, and its place in the list of findings. */
import { useTranslation } from 'react-i18next'
import type { AttackTestHole } from '@nexgile/platform-client'
import { ShellLink } from '../../shell/ShellLink'
import { LINK } from '../looks'
import { SeverityMark } from '../security/parts'
import { checkWords } from './words'

const WORST = ['critical', 'high', 'medium', 'low'] as const

export function Holes({ holes, hrefOf }: { holes: readonly AttackTestHole[]; hrefOf(findingId: string): string }) {
  const { t } = useTranslation()
  if (holes.length === 0) return null
  const rows = [...holes].sort((a, b) => WORST.indexOf(a.severity) - WORST.indexOf(b.severity) || a.foundAt.localeCompare(b.foundAt))
  return (
    <div className="flex min-w-0 flex-col gap-2" data-holes="">
      <h3 className="text-label font-medium">{t('web.attackTests.holes.title')}</h3>
      <ul className="flex min-w-0 flex-col">
        {rows.map(({ id, check, severity, title, detail, request, findingId }) => (
          <li key={id} className="flex min-w-0 flex-col gap-1 border-t border-border py-2.5" data-hole={id}>
            <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <SeverityMark severity={severity} />
              <span dir="auto" className="min-w-0 wrap-anywhere text-label font-medium">{title}</span>
              <span className="text-label-sm text-secondary">{checkWords(t, check)}</span>
            </p>
            {detail && detail !== title && <p dir="auto" className="wrap-anywhere text-label-sm text-secondary">{detail}</p>}
            {request && (
              <p className="min-w-0 text-label-sm" data-shown-by="">
                <code dir="ltr" className="wrap-anywhere font-mono">{`${request.method} https://${request.host}${request.path}`}</code>
                {request.status !== null && <span className="text-secondary"> {t('web.attackTests.holes.answered', { status: request.status })}</span>}
              </p>
            )}
            {findingId && <ShellLink href={hrefOf(findingId)} className={`${LINK} self-start text-label-sm`} aria-label={t('web.attackTests.holes.openOf', { title })} data-finding={findingId}>{t('web.attackTests.holes.open')}</ShellLink>}
          </li>
        ))}
      </ul>
    </div>
  )
}
