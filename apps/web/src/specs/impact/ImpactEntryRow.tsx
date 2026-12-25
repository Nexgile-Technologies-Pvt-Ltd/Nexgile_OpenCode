/**
 * An entry of the impact report (IMP-1): what it is and where, how it was found, of an oddity (IMP-7) whether it stays
 * and who relies on it, who marked it, and for people who may
 * edit the spec **Looked at** and **Not affected**, which are pressed while the person's own mark counts. Pressing a
 * pressed one takes the mark back; **Not affected** asks why. The buttons stay where they are, so the focus does too.
 */
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { IMPACT_LIMITS, type ImpactEntry, type ImpactGroupName, type ImpactMark, type ImpactStart, type WorkItemStatus } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { nameOf } from '../approvals/model'
import { FileLink, USES_LINK } from '../code-uses/UsesResult'
import { STATUS_KEYS } from '../items/model'
import { Labelled, TEXT_AREA } from '../urgent/parts'
import { entryHref, entryWhat, howOf, isOpen, mineOf, type ImpactProblem } from './model'

/** Sends a mark, and answers why it was not taken; null when it was. */
export type MarkEntry = (keys: readonly string[], mark: ImpactMark['mark'] | null, reason?: string) => Promise<ImpactProblem | null>

const SMALL = 'h-8 !px-2.5 text-label-sm'
const PRESSED = '!border-accent !bg-accent/10 font-medium'

function MarkLine({ mark }: { mark: ImpactMark }) {
  const { t } = useTranslation()
  const values = { person: mark.isMine ? t('specs.impact.mark.you') : nameOf(mark.byName, t('specs.approvals.someone')), when: formatDateTime(mark.at), reason: mark.reason ?? '' }
  return (
    <li className={`whitespace-pre-wrap wrap-anywhere ${mark.isChanged ? 'text-foreground/65' : ''}`} data-impact-mark={mark.mark} data-impact-mark-changed={mark.isChanged ? '' : undefined}>
      {t(mark.mark === 'looked_at' ? 'specs.impact.mark.lookedAt' : 'specs.impact.mark.notAffected', values)}
      {mark.isChanged && ` ${t('specs.impact.mark.changed')}`}
    </li>
  )
}

export interface ImpactEntryRowProps {
  entry: ImpactEntry
  group: ImpactGroupName
  starts: readonly ImpactStart[]
  /** The report has code of several repositories: a file is named with its own, since two may have one of the same path. */
  severalRepositories: boolean
  orgSlug: string
  /** Null for people who only read, and in the report of an approval. */
  onMark: MarkEntry | null
}

export function ImpactEntryRow({ entry, group, starts, severalRepositories, orgSlug, onMark }: ImpactEntryRowProps) {
  const { t } = useTranslation()
  const href = entryHref(entry.target, orgSlug)
  const what = group === 'work_items' && Object.hasOwn(STATUS_KEYS, entry.what) ? t(STATUS_KEYS[entry.what as WorkItemStatus]) : entryWhat(group, entry.what, t)
  const isCode = entry.file !== null
  return (
    <li className="flex min-w-0 flex-col gap-1.5 px-3 py-2.5 text-label-sm" data-impact-entry={entry.key} data-impact-open={isOpen(entry) ? '' : undefined}>
      <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
        {href
          ? <ShellLink href={href} className={`${USES_LINK} min-w-0 wrap-anywhere`} data-impact-name=""><bdi>{entry.name}</bdi></ShellLink>
          : <bdi className={`min-w-0 font-medium wrap-anywhere ${isCode ? 'font-mono' : ''}`} data-impact-name="">{entry.name}</bdi>}
        {what && <span className={group === 'oddities' ? 'rounded border border-info/50 bg-info-tint px-1.5' : 'text-foreground/70'} data-impact-what="">{what}</span>}
        {entry.in && group !== 'oddities' && <span className="min-w-0 text-foreground/70 wrap-anywhere">{t('specs.codeUses.in', { name: entry.in })}</span>}
        {entry.project && <span className="min-w-0 rounded bg-foreground/10 px-1.5 wrap-anywhere" data-impact-project={entry.project.key}>{entry.project.name}</span>}
        {entry.tested === false && <span className="rounded border border-destructive/40 px-1.5 text-destructive" data-impact-untested="">{t('specs.impact.noTest')}</span>}
      </p>
      <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-foreground/70">
        <span className="min-w-0 wrap-anywhere">{howOf(entry, starts, t, group)}</span>
        {isCode && entry.steps > 1 && <span>{t('specs.impact.how.steps', { count: entry.steps })}</span>}
        {entry.through && <span className="min-w-0 wrap-anywhere">{t('specs.codeUses.through', { name: entry.through })}</span>}
        {entry.file && <span className="min-w-0 font-mono"><FileLink url={entry.url} file={entry.file} line={entry.line}>{entry.line === null ? entry.file : `${entry.file}:${entry.line}`}</FileLink></span>}
        {entry.file && severalRepositories && entry.repository && <span className="min-w-0 wrap-anywhere" data-impact-repository="">{t('specs.codeUses.in', { name: entry.repository })}</span>}
      </p>
      {entry.in && group === 'oddities' && <p className="min-w-0 wrap-anywhere" dir="auto" data-impact-relied-on=""><span className="font-medium">{t('specs.oddities.reliedOnBy.label')}</span>: {entry.in}</p>}
      {entry.marks.length > 0 && <ul className="flex min-w-0 flex-col gap-0.5">{entry.marks.map((mark, i) => <MarkLine key={`${mark.at}:${i}`} mark={mark} />)}</ul>}
      {onMark && <MarkButtons entry={entry} onMark={onMark} />}
    </li>
  )
}

function MarkButtons({ entry, onMark }: { entry: ImpactEntry; onMark: MarkEntry }) {
  const { t } = useTranslation()
  const id = useId()
  const mine = mineOf(entry.marks)
  const [asking, setAsking] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<ImpactProblem | null>(null)
  const running = useRef(false)
  const area = useRef<HTMLTextAreaElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const words = reason.trim()
  const tooLong = words.length > IMPACT_LIMITS.reasonChars
  useEffect(() => {
    if (asking) area.current?.focus()
  }, [asking])

  const close = () => {
    setAsking(false)
    opener.current?.focus()
  }
  async function mark(as: ImpactMark['mark'] | null, why?: string) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    // the buttons are not switched off meanwhile: a browser takes the focus from one that is
    const refused = await onMark([entry.key], as, why)
    running.current = false
    setBusy(false)
    setProblem(refused)
    if (!refused && as === 'not_affected') close()
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (words && !tooLong) void mark('not_affected', words)
  }
  const ask = () => {
    setReason(mine?.reason ?? '')
    setAsking(true)
  }
  return (
    <div className="flex min-w-0 flex-col gap-2" aria-busy={busy}>
      <div className="flex min-w-0 flex-wrap gap-2">
        <SecondaryButton className={`${SMALL} ${mine?.mark === 'looked_at' ? PRESSED : ''}`} aria-pressed={mine?.mark === 'looked_at'} aria-disabled={busy} aria-label={t('specs.impact.mark.lookedAtLabel', { name: entry.name })} onClick={() => void mark(mine?.mark === 'looked_at' ? null : 'looked_at')} data-impact-looked-at="">
          {t('specs.impact.mark.lookedAtAction')}
        </SecondaryButton>
        <SecondaryButton ref={opener} className={`${SMALL} ${mine?.mark === 'not_affected' ? PRESSED : ''}`} aria-pressed={mine?.mark === 'not_affected'} aria-expanded={asking} aria-controls={asking ? `${id}-form` : undefined} aria-disabled={busy} aria-label={t('specs.impact.mark.notAffectedLabel', { name: entry.name })} onClick={() => (asking ? close() : ask())} data-impact-not-affected="">
          {t('specs.impact.mark.notAffectedAction')}
        </SecondaryButton>
      </div>
      {asking && (
        <form
          id={`${id}-form`}
          className="flex min-w-0 max-w-xl flex-col gap-2 rounded-md border border-border p-3"
          onSubmit={submit}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return
            event.stopPropagation()
            close()
          }}
          data-impact-reason-form=""
        >
          <Labelled id={`${id}-reason`} label={t('specs.impact.mark.reason')} hint={<span className={tooLong ? 'text-destructive' : ''}>{t('specs.impact.mark.reasonHint', { used: words.length, max: IMPACT_LIMITS.reasonChars })}</span>}>
            <textarea ref={area} id={`${id}-reason`} rows={2} className={TEXT_AREA} value={reason} maxLength={IMPACT_LIMITS.reasonChars + 100} aria-invalid={tooLong ? true : undefined} aria-describedby={`${id}-reason-hint`} onChange={(event) => setReason(event.target.value)} data-impact-reason="" />
          </Labelled>
          <div className="flex flex-wrap gap-2">
            <PrimaryButton type="submit" className={SMALL} disabled={!words || tooLong} aria-disabled={busy || !words || tooLong} data-impact-reason-save="">{t(busy ? 'specs.impact.mark.saving' : 'specs.impact.mark.save')}</PrimaryButton>
            <SecondaryButton className={SMALL} onClick={close}>{t('specs.project.cancel')}</SecondaryButton>
            {mine?.mark === 'not_affected' && <SecondaryButton className={SMALL} onClick={() => { close(); void mark(null) }} data-impact-take-back="">{t('specs.impact.mark.takeBack')}</SecondaryButton>}
          </div>
        </form>
      )}
      <SpecsProblemNotice problem={problem} />
    </div>
  )
}
