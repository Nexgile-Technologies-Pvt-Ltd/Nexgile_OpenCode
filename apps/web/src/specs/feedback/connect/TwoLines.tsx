/**
 * **Add two lines yourself** (BTN-3): the lines with the right key, a press that copies them, the live example, a test message, and what was
 * heard from the application. In an empty project the key is made with the first press that needs it.
 */
import { useId, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Copy, Send, Settings2 } from 'lucide-react'
import type { FeedbackSender, FeedbackTest } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { Notice, SecondaryButton } from '../../../pages/page-parts'
import type { FeedbackProblem } from '../model'
import { FeedbackProblemNotice } from '../parts'
import { aboutTest, heardFrom, hostOf, hoursLeft } from './model'
import { Card, Chip, CodeBlock, SMALL_BUTTON } from './parts'

export interface TwoLinesProps {
  /** Null while the project has none. */
  sender: FeedbackSender | null
  lines: readonly [script: string, element: string]
  codeRef: RefObject<HTMLPreElement>
  tests: readonly FeedbackTest[]
  now: number
  /** The last time of asking for news failed. */
  isOld: boolean
  mayChange: boolean
  busy: 'lines' | 'live' | 'test' | null
  copied: 'yes' | 'byHand' | null
  tested: boolean
  problem: FeedbackProblem | null
  areSettingsOpen: boolean
  settings: ReactNode
  onCopy(): void
  onLive(): void
  onTest(): void
  onSettings(): void
  onSwitchOn(): void
}

export function TwoLines(props: TwoLinesProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const { sender, tests, now, busy, mayChange } = props
  const heard = sender && heardFrom(sender, now, i18n.language, t('specs.feedback.desk.live.justNow'))
  const hasNoAddress = (sender?.addresses.length ?? 0) === 0
  const press = (what: NonNullable<TwoLinesProps['busy']>) => ({ className: SMALL_BUTTON, disabled: busy === what, 'aria-busy': busy === what || undefined })
  return (
    <Card
      title={t('specs.feedback.connect.lines.title')}
      aside={
        mayChange && sender && (
          <SecondaryButton className={`${SMALL_BUTTON} border-transparent`} aria-expanded={props.areSettingsOpen} aria-controls={props.areSettingsOpen ? `${id}-settings` : undefined} onClick={props.onSettings} data-connect-settings="">
            <Settings2 aria-hidden="true" className="size-4 shrink-0" />
            {t('specs.feedback.connect.settings.open')}
          </SecondaryButton>
        )
      }
      data-connect-card="lines"
    >
      {sender && !sender.enabled && (
        <Notice tone="info">
          <span className="flex flex-wrap items-center justify-between gap-2">
            {t('specs.feedback.connect.lines.off')}
            {mayChange && <SecondaryButton className={SMALL_BUTTON} onClick={props.onSwitchOn} data-connect-switch-on="">{t('specs.feedback.connect.settings.switchOn')}</SecondaryButton>}
          </span>
        </Notice>
      )}
      <CodeBlock label={t('specs.feedback.connect.lines.code')} code={props.lines.join('\n')} codeRef={props.codeRef} data-connect-lines="" />
      {mayChange && !sender && <p className="text-label-sm text-foreground/70">{t('specs.feedback.connect.lines.keyComes')}</p>}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {mayChange && (
          <>
            <SecondaryButton {...press('lines')} onClick={props.onCopy} data-connect-copy=""><Copy aria-hidden="true" className="size-3.5 shrink-0" />{t('specs.feedback.connect.lines.copy')}</SecondaryButton>
            <SecondaryButton {...press('live')} onClick={props.onLive} data-connect-live="">{t('specs.feedback.connect.lines.live')}</SecondaryButton>
            <SecondaryButton {...press('test')} onClick={props.onTest} data-connect-test=""><Send aria-hidden="true" className="size-3.5 shrink-0" />{t('specs.feedback.connect.test.send')}</SecondaryButton>
          </>
        )}
        <p role="status" className="ms-auto flex min-w-0 flex-wrap items-center gap-2 text-label-sm text-foreground/70 wrap-anywhere" data-connect-heard={heard ? 'yes' : 'no'}>
          <span>{heard ? t(heard.words.key, heard.words.values) : t('specs.feedback.connect.heard.nothing')}</span>
          {heard?.isDevelopment && <Chip tone="quiet">{t('specs.feedback.connect.address.development')}</Chip>}
        </p>
      </div>
      {props.isOld && <p role="status" className="text-label-sm text-foreground/70" data-connect-old="">{t('specs.feedback.connect.heard.old')}</p>}
      <p role="status" data-press-result="" className="text-label-sm empty:hidden" data-connect-copied={props.copied ?? undefined}>
        {props.copied === 'yes' ? t(hasNoAddress ? 'specs.feedback.connect.lines.copiedNoAddress' : 'specs.feedback.connect.lines.copied') : props.copied ? t('specs.feedback.connect.copy.byHand') : ''}
      </p>
      <FeedbackProblemNotice problem={props.problem} />
      {props.areSettingsOpen && mayChange && sender && <div id={`${id}-settings`} className="@container border-t border-border pt-4">{props.settings}</div>}
      <TestList tests={tests} sender={sender} now={now} isNew={props.tested} />
    </Card>
  )
}

/** The messages that were marked as a test: they show that it works, and are gone after a day. */
function TestList({ tests, sender, now, isNew }: { tests: readonly FeedbackTest[]; sender: FeedbackSender | null; now: number; isNew: boolean }) {
  const { t } = useTranslation()
  const mine = tests.filter((test) => test.senderId === sender?.id && Date.parse(test.goesAt) > now)
  return (
    <>
      <p role="status" className="text-label-sm empty:hidden" data-connect-tested={isNew || undefined}>{isNew ? t('specs.feedback.connect.test.arrived') : ''}</p>
      {mine.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1.5 border-t border-border pt-3">
          <h3 className="text-label font-semibold">{t('specs.feedback.connect.test.title')}</h3>
          <ul className="flex min-w-0 flex-col gap-2" data-connect-tests={mine.length}>
            {mine.slice(0, 3).map((test) => {
              const hours = hoursLeft(test, now)
              return (
                <li key={test.id} className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-label-sm">
                  <Chip tone="quiet">{t('specs.feedback.connect.test.mark')}</Chip>
                  <span className="line-clamp-3 min-w-0 flex-1 basis-40 whitespace-pre-line wrap-anywhere" dir="auto">{test.words}</span>
                  <span className="basis-full text-foreground/70 wrap-anywhere">{[test.from === null ? t('specs.feedback.connect.test.here') : test.from === 'signed' ? t('specs.feedback.connect.test.signed') : hostOf(test.from), ...aboutTest(test, t), t(hours.key, hours.values)].join(', ')}</span>
                </li>
              )
            })}
          </ul>
          {mine.length > 3 && <p className="text-label-sm text-foreground/70">{t('specs.feedback.connect.test.more', { count: mine.length - 3, n: formatNumber(mine.length - 3) })}</p>}
        </div>
      )}
    </>
  )
}
