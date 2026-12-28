/**
 * What a customer's own application sent with somebody's words (BTN-1): the sender's name, the page, the version, the
 * language and the device, the person's id there, and the application's last errors. All of it is what the application says,
 * shown as text: a page's address is no link, since whoever wrote the message may have written it.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { AppWindow } from 'lucide-react'
import type { FeedbackItem, FeedbackKind } from '@nexgile/platform-client'
import { SPECS_HEADING, SPECS_HEADING_ICON, SPECS_SECTION } from '../components/specs-styles'

export const KIND_KEYS: Readonly<Record<FeedbackKind, string>> = {
  problem: 'specs.feedback.kind.problem',
  wish: 'specs.feedback.kind.wish',
  praise: 'specs.feedback.kind.praise',
}

export function KindBadge({ kind }: { kind: FeedbackKind }) {
  const { t } = useTranslation()
  return <span className="inline-flex w-fit shrink-0 items-center rounded-full border border-border px-2 py-0.5 text-label-sm" data-feedback-kind={kind}>{t(KIND_KEYS[kind])}</span>
}

export function FromApplication({ item }: { item: Pick<FeedbackItem, 'application' | 'metadata' | 'submitter'> }) {
  const { t } = useTranslation()
  const { application, metadata, submitter } = item
  if (!application) return null
  const says = (name: string) => (metadata[name] === undefined ? null : String(metadata[name]))
  const person = submitter.kind === 'external' ? submitter.personId : null
  const rows: Array<[name: string, label: string, value: ReactNode]> = [
    ['sender', t('specs.feedback.app.sender'), application.sender?.name ?? <span className="text-foreground/70">{t('specs.feedback.app.senderDeleted')}</span>],
    ['page', t('specs.feedback.app.page'), says('page')],
    ['version', t('specs.feedback.app.version'), says('version')],
    ['device', t('specs.feedback.app.device'), says('device')],
    ['language', t('specs.feedback.app.language'), says('language')],
    ['person', t('specs.feedback.app.person'), person ? <>{person} <span className="text-foreground/70">{t('specs.feedback.app.says')}</span></> : null],
  ]
  return (
    <section className={SPECS_SECTION} aria-label={t('specs.feedback.app.title')} data-feedback-section="application">
      <h3 className={SPECS_HEADING}><AppWindow aria-hidden="true" className={SPECS_HEADING_ICON} />{t('specs.feedback.app.title')}</h3>
      <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-label-sm">
        {rows.filter(([, , value]) => value !== null).map(([name, label, value]) => (
          <div key={name} className="contents" data-feedback-app={name}>
            <dt className="text-foreground/70">{label}</dt>
            <dd className="min-w-0 break-words [overflow-wrap:anywhere]">{value}</dd>
          </div>
        ))}
      </dl>
      {application.errors.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <h4 id="feedback-app-errors" className="text-label-sm font-medium">{t('specs.feedback.app.errors')}</h4>
          <ul aria-labelledby="feedback-app-errors" className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border" data-feedback-app-errors="">
            {application.errors.map((error, i) => (
              <li key={i} className="flex min-w-0 flex-col gap-0.5 px-3 py-2 font-mono text-label-sm">
                <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{error.message}</span>
                {error.place && <span className="text-foreground/70 [overflow-wrap:anywhere]">{error.place}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
