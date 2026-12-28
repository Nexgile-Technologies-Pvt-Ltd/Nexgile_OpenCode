/**
 * **Add two lines yourself** (BTN-3): the lines with the right key, a press that copies them, the live example, a test message, and what was
 * heard from the application. In an empty project the key is made with the first press that needs it.
 */
import { useId, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Copy, Send, Settings2 } from 'lucide-react'
import type { FeedbackSender, FeedbackTest } from '@nexgile/platform-client'
import { Notice, SecondaryButton } from '../../../pages/page-parts'
import { SPECS_FIELD, SPECS_LABEL } from '../../components/specs-styles'
import type { FeedbackProblem } from '../model'
import { FeedbackProblemNotice } from '../parts'
import { aboutTest, heardFrom, hostOf, hoursLeft, type Words } from './model'
import { Card, Chip, CodeBlock, SMALL_BUTTON } from './parts'

/** Where the application runs. Without an address nothing is taken from it. */
export function AddressField({ label, hint, typed, problem, busy = false, onType, onAdd }: { label: string; hint: string; typed: string; problem: Words | null; busy?: boolean; onType(typed: string): void; onAdd(): void }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <form
      className="flex min-w-0 flex-col gap-1.5"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        event.stopPropagation()
        onAdd()
      }}
    >
      <label htmlFor={id} className={SPECS_LABEL}>{label}</label>
      <div className="flex min-w-0 flex-wrap gap-2">
        <input
          id={id}
          type="text"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder={t('specs.feedback.connect.address.example')}
          value={typed}
          onChange={(event) => onType(event.target.value)}
          aria-invalid={problem ? true : undefined}
          aria-describedby={`${id}-hint${problem ? ` ${id}-problem` : ''}`}
          className={`${SPECS_FIELD} flex-1 basis-40`}
          data-connect-address=""
        />
        <SecondaryButton type="submit" className="rounded-lg !px-3 !text-label-sm" disabled={busy} data-connect-address-add="">{t('specs.feedback.connect.address.add')}</SecondaryButton>
      </div>
      {problem && <p id={`${id}-problem`} role="alert" className="text-label-sm text-destructive wrap-anywhere">{t(problem.key, problem.values)}</p>}
      <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{hint}</p>
    </form>
  )
}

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
  busy: 'lines' | 'live' | 'test' | 'address' | null
  copied: 'yes' | 'byHand' | null
  tested: boolean
  problem: FeedbackProblem | null
  address: { typed: string; problem: Words | null }
  areSettingsOpen: boolean
  settings: ReactNode
  onCopy(): void
  onLive(): void
  onTest(): void
  onSettings(): void
  onSwitchOn(): void
  onAddress(typed: string): void
  onAddAddress(): void
}

export function TwoLines(props: TwoLinesProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const { sender, tests, now, busy, mayChange } = props
  const heard = sender && heardFrom(sender, now, i18n.language, t('specs.feedback.desk.live.justNow'))
  const needsAddress = mayChange && (sender?.addresses.length ?? 0) === 0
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
      {needsAddress && <AddressField label={t('specs.feedback.connect.address.where')} hint={t('specs.feedback.connect.address.whereHint')} typed={props.address.typed} problem={props.address.problem} busy={busy === 'address'} onType={props.onAddress} onAdd={props.onAddAddress} />}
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
      <p role="status" className="text-label-sm empty:hidden" data-connect-copied={props.copied ?? undefined}>
        {props.copied === 'yes' ? t(needsAddress ? 'specs.feedback.connect.lines.copiedNoAddress' : 'specs.feedback.connect.lines.copied') : props.copied ? t('specs.feedback.connect.copy.byHand') : ''}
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
          {mine.length > 3 && <p className="text-label-sm text-foreground/70">{t('specs.feedback.connect.test.more', { count: mine.length - 3, n: mine.length - 3 })}</p>}
        </div>
      )}
    </>
  )
}
