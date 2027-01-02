/**
 * LRN-5: what a proposal of **Improve our skills** looks like, in the box on **Automations** and **Skills** and in its sheets: what the agent saw
 * with the numbers, the lines that come and go, and what the person may do. A line says "Added" or "Taken out" in words, so that nobody needs
 * the green and the red. The server decides who may do what; here is only what it said.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { SKILL_LEARNING_LIMITS, type ChangedLine, type SkillProposalSummary } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { formatDate } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { useUnsentText } from '../../studio/unsent'
import { ChangedWords, wordings } from '../components/ChangedWords'
import { useWhoCan } from '../components/only-read'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { PieceButton, usePiecePresses, type PieceAction } from '../components/piece-actions'
import { SheetLink } from '../components/SideSheet'
import { SPECS_AREA, SPECS_LABEL, SPECS_LINK, SPECS_LINK_ACTION } from '../components/specs-styles'
import { acceptWords, canTry, CARD_LINES, decidedWords, helpedWords, hinderWords, lineGroups, proposalSheet, sawWords, scheduleWords, subjectLink, titleOf, trySheet, type LineGroup, type ProposalPlace, type Say } from './proposals-model'
import type { Proposals } from './use-proposals'

const useSay = (): { t: Say; locale: string } => {
  const { t, i18n } = useTranslation()
  return { t: (key, values) => t(key, values), locale: i18n.language || 'en' }
}

// ── the lines ─────────────────────────────────────────────────────────────────

const GROUP: Readonly<Record<LineGroup['mark'], { word: string; line: string; name: string }>> = {
  added: { word: 'specs.automations.learned.lines.added', line: 'bg-success-tint', name: 'text-success' },
  taken_out: { word: 'specs.automations.learned.lines.takenOut', line: 'bg-destructive-tint line-through decoration-1', name: 'text-destructive' },
}

/** The lines that come and go, each group with its word over it. Where a line takes the place of another one, the words that differ are marked. */
export function ChangeLines({ lines, left = 0, more }: { lines: readonly ChangedLine[]; /** How many more there are. */ left?: number; /** Where those are. */ more?: React.ReactNode }) {
  const { t } = useSay()
  const groups = lineGroups(lines)
  if (groups.length === 0) return null
  const others = (at: number): readonly string[] => {
    const [group, before, after] = [groups[at]!, groups[at - 1], groups[at + 1]]
    const pair = group.mark === 'added' ? before : after
    return pair && pair.lines.length === group.lines.length ? pair.lines : []
  }
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-lg bg-foreground/[0.04] px-2.5 py-2 text-label-sm" data-proposal-lines={lines.length + left}>
      {groups.map((group, at) => {
        const { word, line, name } = GROUP[group.mark]
        const pairs = others(at)
        const Mark = group.mark === 'added' ? 'ins' : 'del'
        return (
          <div key={at} className="flex min-w-0 flex-col gap-0.5" data-proposal-change={group.mark}>
            <p className={`text-caption font-semibold ${name}`}>{t(word)}</p>
            {group.lines.map((text, n) => {
              const other = pairs[n]
              const words = other === undefined ? null : group.mark === 'added' ? wordings(other, text).after : wordings(text, other).before
              return (
                <p key={n} className="min-w-0 wrap-anywhere">
                  <Mark className={`rounded-sm box-decoration-clone px-1 whitespace-pre-wrap text-foreground ${line} ${group.mark === 'added' ? 'no-underline' : ''}`}>{words ? <ChangedWords parts={words} removed={group.mark === 'taken_out'} /> : text}</Mark>
                </p>
              )
            })}
          </div>
        )
      })}
      {left > 0 && <p className="text-foreground/70" data-proposal-lines-left={left}>{t('specs.automations.learned.lines.left', { count: left })} {more}</p>}
    </div>
  )
}

// ── what can be done ──────────────────────────────────────────────────────────

export interface ActsProps {
  proposal: SkillProposalSummary
  canDecide: boolean
  at: ProposalPlace
  now: number
  proposals: Pick<Proposals, 'busy' | 'problems' | 'accept' | 'goBack' | 'reject' | 'recommend' | 'send'>
  /** In the sheet of the try itself there is no button that opens it. */
  withTry?: boolean
}

/** The buttons of a proposal that waits, or what became of it. After a press the focus is on what became of it. */
export function ProposalActs({ proposal: p, canDecide, at, now, proposals, withTry = true }: ActsProps) {
  const { t, locale } = useSay()
  const who = useWhoCan()
  const id = useId()
  const presses = usePiecePresses()
  const [isRejecting, setIsRejecting] = useState(false)
  // the list shows other ones, or the sheet closes: the reason that was begun is there when it is rejected again
  const [reason, setReason] = useUnsentText(`learned.not.${p.id}`)
  const box = useRef<HTMLDivElement>(null)
  const isBusy = proposals.busy.has(p.id)
  const find = (what: string) => focusSoon(() => box.current?.querySelector<HTMLElement>(what))
  const done = async (answer: Promise<boolean>): Promise<void> => {
    if (await answer) find('[data-proposal-decided]')
  }
  const reject = async (): Promise<boolean> => {
    const isDone = await proposals.reject(p, reason)
    if (isDone) setReason('')
    return isDone
  }
  // somebody else decided about it while the reason was being written
  useEffect(() => {
    if (p.state !== 'waits') setIsRejecting(false)
  }, [p.state])
  const title = titleOf(p, t)
  const when = (iso: string | null) => (iso ? (relativeTime(iso, now, locale) ?? formatDate(iso, { locale })) : '')
  const act = (label: string, onPress: () => unknown): PieceAction => ({ label, says: t('specs.automations.learned.says', { action: label, title }), onPress })
  const hinder = p.state === 'waits' ? hinderWords(p, who) : null
  const link = subjectLink(p, at)
  const helped = p.state === 'accepted' ? helpedWords(p.helped, locale, t) : null
  const isTried = withTry && canTry(p, canDecide)
  return (
    <div ref={box} className="flex min-w-0 flex-col gap-2" data-proposal-acts={p.state}>
      <div aria-live="polite" className="flex min-w-0 flex-col gap-1 text-label-sm empty:hidden">
        {p.state !== 'waits' && (
          <div tabIndex={-1} className="flex min-w-0 flex-col gap-1 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-accent" data-proposal-decided={p.state}>
            <p className="font-medium">{decidedWords(p, when(p.decidedAt), t)}</p>
            {p.reason && <p className="wrap-anywhere text-foreground/75" data-proposal-reason="">{t('specs.automations.learned.decided.reason', { reason: p.reason })}</p>}
          </div>
        )}
        {helped && <p data-proposal-helped={helped.isGone ? 'gone' : 'again'}>{helped.text}</p>}
        {p.state === 'accepted' && p.goBackUntil && <p className="text-foreground/75">{t('specs.automations.learned.goBackUntil', { day: formatDate(p.goBackUntil, { locale }) })}</p>}
        {hinder && <p className="text-foreground/75" data-proposal-hinder={p.hinder ?? ''}>{hinder}</p>}
        {p.state === 'waits' && p.recommended.people > 0 && <p data-proposal-recommended={p.recommended.people}>{t('specs.automations.learned.recommended', { count: p.recommended.people })}</p>}
      </div>
      <SpecsProblemNotice problem={proposals.problems[p.id] ?? null} />
      {isRejecting && p.state === 'waits' ? (
        <div
          role="group"
          aria-label={t('specs.automations.learned.says', { action: t('specs.automations.learned.reject.open'), title })}
          className="flex min-w-0 flex-col gap-2"
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || isBusy) return
            // the sheet around it stays
            event.preventDefault()
            setIsRejecting(false)
            find('[data-proposal-reject]')
          }}
          data-proposal-rejecting=""
        >
          <label htmlFor={`${id}-reason`} className={SPECS_LABEL}>{t('specs.automations.learned.reject.reason')}</label>
          <textarea id={`${id}-reason`} rows={2} maxLength={SKILL_LEARNING_LIMITS.reasonChars} value={reason} onChange={(event) => setReason(event.target.value)} aria-describedby={`${id}-hint`} className={SPECS_AREA} disabled={isBusy} data-proposal-reason-field="" />
          <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{t('specs.automations.learned.reject.hint')}</p>
          <div className="flex min-w-0 flex-wrap gap-2">
            <PieceButton action={{ label: t('specs.automations.learned.reject.do'), onPress: () => done(reject()) }} presses={presses} main isLocked={isBusy} />
            <SecondaryButton
              className="min-h-8 px-3 py-1 text-label-sm max-sm:min-h-11 pointer-coarse:min-h-11"
              disabled={isBusy}
              onClick={() => {
                setIsRejecting(false)
                find('[data-proposal-reject]')
              }}
            >
              {t('specs.automations.learned.reject.cancel')}
            </SecondaryButton>
          </div>
        </div>
      ) : (
        <div className="flex min-w-0 flex-wrap items-center gap-2 empty:hidden">
          {p.canAccept && <PieceButton action={act(acceptWords(p, t), () => done(proposals.accept(p)))} presses={presses} main isLocked={isBusy} />}
          {p.canSend && <PieceButton action={act(t('specs.automations.learned.send', { name: p.forUser?.name ?? t('specs.automations.learned.somebody') }), () => proposals.send(p))} presses={presses} main isLocked={isBusy} />}
          {p.canRecommend && !p.canSend && <PieceButton action={act(t(p.recommended.byMe ? 'specs.automations.learned.recommendNot' : 'specs.automations.learned.recommend'), () => proposals.recommend(p, !p.recommended.byMe))} presses={presses} main={!p.recommended.byMe} isLocked={isBusy} />}
          {isTried && (
            <SheetLink sheet={trySheet(p.id)} className="inline-flex min-h-8 min-w-0 max-w-full items-center rounded-lg border border-border bg-background px-3 py-1 text-center text-label-sm font-medium wrap-anywhere text-foreground no-underline outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-accent max-sm:min-h-11 pointer-coarse:min-h-11" aria-label={t('specs.automations.learned.says', { action: t('specs.automations.learned.try.open'), title })} data-proposal-try="">
              {t('specs.automations.learned.try.open')}
            </SheetLink>
          )}
          {canDecide && p.state === 'waits' && (
            <SecondaryButton
              className="min-h-8 px-3 py-1 text-label-sm max-sm:min-h-11 pointer-coarse:min-h-11"
              disabled={isBusy}
              aria-label={t('specs.automations.learned.says', { action: t('specs.automations.learned.reject.open'), title })}
              onClick={() => {
                setIsRejecting(true)
                find('[data-proposal-reason-field]')
              }}
              data-proposal-reject=""
            >
              {t('specs.automations.learned.reject.open')}
            </SecondaryButton>
          )}
          {p.state === 'accepted' && p.goBackUntil && <PieceButton action={act(t('specs.automations.learned.goBack'), () => done(proposals.goBack(p)))} presses={presses} isLocked={isBusy} />}
          {link && p.state !== 'waits' && <ShellLink href={link.href} className={`${SPECS_LINK} text-label-sm`} data-proposal-subject="">{t(link.key)}</ShellLink>}
        </div>
      )}
    </div>
  )
}

// ── a card ────────────────────────────────────────────────────────────────────

/** What is said of a proposal before its lines: what the agent saw, with the numbers, and when a new automation would run. */
export function ProposalWhy({ proposal: p, children }: { proposal: SkillProposalSummary; children?: React.ReactNode }) {
  const { t, locale } = useSay()
  const schedule = scheduleWords(p.schedule, locale, t)
  return (
    <>
      <p className="min-w-0 text-label-sm wrap-anywhere text-foreground/80" data-proposal-saw="">{sawWords(p, locale, t)} {children}</p>
      {schedule && <p className="text-label-sm text-foreground/80" data-proposal-schedule="">{schedule}</p>}
    </>
  )
}

export function ProposalCard(props: Omit<ActsProps, 'withTry'>) {
  const { proposal: p } = props
  const { t } = useSay()
  const id = useId()
  const title = titleOf(p, t)
  const lines = p.lines.slice(0, CARD_LINES)
  return (
    <li aria-labelledby={id} className="flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-raised px-3.5 py-3" data-proposal={p.id} data-proposal-kind={p.kind} data-proposal-state={p.state}>
      <h3 id={id} className="min-w-0 text-label font-semibold wrap-anywhere" data-proposal-title="">{title}</h3>
      <ProposalWhy proposal={p}>
        <SheetLink sheet={proposalSheet(p.id)} className={`${SPECS_LINK_ACTION} whitespace-nowrap`} aria-label={t('specs.automations.learned.says', { action: t('specs.automations.learned.where'), title })}>{t('specs.automations.learned.where')}</SheetLink>
      </ProposalWhy>
      <ChangeLines
        lines={lines}
        left={p.lines.length - lines.length + p.linesLeft}
        more={<SheetLink sheet={proposalSheet(p.id)} className={SPECS_LINK_ACTION} aria-label={t('specs.automations.learned.says', { action: t('specs.automations.learned.lines.all'), title })}>{t('specs.automations.learned.lines.all')}</SheetLink>}
      />
      <ProposalActs {...props} />
    </li>
  )
}
