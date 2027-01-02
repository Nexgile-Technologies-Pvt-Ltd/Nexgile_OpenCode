/**
 * One open point, `/o/:orgSlug/specs/:projectKey/open-points/OP-:number` (REG-1): what each side says, beside each other,
 * what was decided, by whom and why, what it concerns, and everything that happened to it with its comments.
 *
 * An assumption (REG-4) has what the team goes on with in place of the sides, and what rests on it (`RestsOnIt`). It is
 * confirmed, or it was wrong; then the agent suggests the changes there.
 *
 * A rule of a feature that looks wrong (RUL-4) stands with its lines of code beside what speaks against it. It is kept, it
 * is to be fixed (then the page has its bug, and what the fix waits for), or nobody knows yet. The test cases that found
 * the old system doing something else stand below it (RUL-8, TestsOfPoint.tsx).
 *
 * An oddity (IMP-7) has the files where the product does it in place of the rule and the sides. Of both, the page says who
 * relies on it, and after **Keep** the test that holds it; an editor may still change who, where and until when.
 *
 * Who may edit the project's documents answers what an agent proposed at once or keeps it in the list, decides, dismisses, opens again and assigns. A
 * person who may only comment adds comments and links, and changes the points they added themselves while nobody decided
 * them. A decided point goes to the project's decision log with one press, and to the agent for the changes it asks for
 * (agent.ts). Each change sends the version the page shows: when someone was faster, the page says so and shows the point as
 * it is now. It is read again when someone changes it.
 */
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { serverNow } from '../../server-clock'
import { useKeptOpen } from '../../shell/kept-place'
import { SPECS_LINK, SPECS_LINK_WRAP, SPECS_SECTION, SPECS_SIDE as SIDE } from '../components/specs-styles'
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, isOddityKind, isSettledPoint, OPEN_POINT_LIMITS, type OpenPoint, type OpenPointAlike, type OpenPointDetail, type OpenPointEvent, type OpenPointLink, type OpenPointState, type SpecProjectDetail, type UpdateOpenPointBody } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { formatDate, formatDateTime } from '../../format'
import { PrimaryButton, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { useFlag } from '../../shell/flags'
import NotFoundPage from '../../shell/NotFoundPage'
import { useShownAs } from '../../shell/was-here'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { isBusyElsewhere } from '../../shell/page-heading'
import { useSession } from '../../shell/session'
import { useOnlyReadWords, useWhoCan } from '../components/only-read'
import { ProjectFrame } from '../components/ProjectFrame'
import { sendWithKeys } from '../components/send-with-keys'
import { PeopleNotRead } from '../components/lists-not-read'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { useProjectEventsOf } from '../design-docs/links-store'
import { sendUnlessSo } from '../hooks/already-so'
import { HeldVersion } from '../hooks/held-version'
import { useFieldDraft } from '../hooks/useFieldDraft'
import { useSpecsByName, type SpecsClient } from '../hooks/useSpecsProject'
import { WhatFollows } from '../outside-actions/WhatFollows'
import { WithProject } from '../pages/WithProject'
import { DecideDialog as OldDifferenceDialog } from '../old-specs/DecideDialog'
import { oldSpecsSearch } from '../old-specs/model'
import { designDocPath, oldSpecsPlanPath, openPointPath, questionSetPath } from '../paths'
import { seesLess } from '../permissions'
import { QUESTION_SETS_FLAG } from '../question-sets/model'
import { startSearch } from '../question-sets/start'
import { Submitter } from '../submission'
import { isText, unsentOf, useUnsentText } from '../../studio/unsent'
import { useShellSearch } from '../../shell/router'
import { WalkNote, WalkSteps } from '../components/walk/WalkSteps'
import { useVersionTimes } from '../versions/parts'
import { askAboutPoints, usePointsAgent } from './agent'
import { AlikeSection, sameAnswer, waits, type AlikeOfPoint, type SameAnswer } from './AlikePoints'
import { CheckedDialog, DecideDialog, EditDialog, ReasonDialog, TextArea, type Outcome, type TextChange } from './dialogs'
import { LinkDialog } from './LinkDialog'
import { dueFault, eventText, eventWords, isQuestion, mayChangeAfter, mayChangePoint, pointProblem, pointRights, stateKey, today, type PointProblem, type PointRights } from './model'
import { EditOddityDialog } from './OddityDialogs'
import { OddityCode, PointsNav, ReliedOnBy, TestOfPoint, untilKey, UntilText } from './oddity-parts'
import { HANDBOOK_CHOICES, keepOrFix, PointChoices, type PointChoice } from './PointChoices'
import { FixRuleDialog, KeepRuleDialog, UnknownRuleDialog } from './rule-dialogs'
import { FixState, ruleHeading, RuleOfPoint } from './RuleOfPoint'
import { TestsOfPoint } from './TestsOfPoint'
import { AssumptionTexts, DueText, FIELD, OwnerOptions, PersonName, PointKindBadge, PointStateBadge, SideCards, useLinkWords, useMembers, type Members, type Place } from './parts'
import { RestsOnIt } from './RestsOnIt'
import { pointRef, usePointsWalk } from './walk'

const unsentComment = (pointId: string) => `openPoint.${pointId}.comment`

const OLD_DIFFERENCE_SAID = { code: 'specs.openPoints.oldDifference.code', handbook: 'specs.openPoints.oldDifference.handbook', expert: 'specs.openPoints.oldDifference.asked' } as const

/** Lines of the history at first; the earlier ones are one press away. */
export const HISTORY_SHOWN = 50
export type PointDialog = 'code' | 'handbook' | 'expert' | 'decide' | 'confirmed' | 'wrong' | 'dismissed' | 'reopened' | 'edit' | 'link' | 'keep' | 'fix' | 'unknown'
/** RUL-4: the same of a rule that looks wrong. */
const VERDICT_TITLES = { keep: 'specs.openPoints.page.kept', fix: 'specs.openPoints.page.toFix' } as const
/** IMP-7: an oddity is no rule. */
const ODDITY_TITLES = { keep: 'specs.oddities.page.kept', fix: 'specs.oddities.page.toFix' } as const
/** What stands above what a point came to; a dismissed one came to nothing. */
const OUTCOME_KEYS: Partial<Record<OpenPointState, string>> = { decided: 'specs.openPoints.page.decision', confirmed: 'specs.openPoints.page.confirmed', wrong: 'specs.openPoints.page.wrong' }

function HistoryLine({ event, point, now }: { event: OpenPointEvent; point: OpenPoint; now: number }) {
  const { t, i18n } = useTranslation()
  const { day } = useVersionTimes()
  const { body, before, reason } = eventText(event)
  return (
    <li className="flex min-w-0 flex-col gap-1 py-3 text-label-sm first:pt-0" data-point-event={event.event}>
      <p className="min-w-0 wrap-anywhere">
        <span dir="auto">{eventWords(event, point.sides, t, day, point)}</span> <time dateTime={event.at} title={formatDateTime(event.at)} className="text-foreground/70">{relativeTime(event.at, now, i18n.language) ?? ''}</time>
      </p>
      {body && (
        <div className={`min-w-0 whitespace-pre-wrap wrap-anywhere ${event.event === 'comment' ? 'rounded-md border border-border bg-sunken px-3 py-2' : 'border-l-2 border-border pl-2'}`} dir="auto" data-point-event-text="">
          {before && <span className="block text-foreground/70">{t('specs.openPoints.history.before')}</span>}
          {body}
        </div>
      )}
      {reason && <p className="min-w-0 whitespace-pre-wrap wrap-anywhere text-foreground/70" dir="auto">{t('specs.openPoints.because', { reason })}</p>}
    </li>
  )
}

export interface PointViewProps {
  at: Place
  detail: OpenPointDetail
  me: string
  /** A guest of the project (SGN-10), who sees no code. */
  isGuest?: boolean
  rights: PointRights
  members: Members
  /** In the place of the owner: the people could not be read. */
  peopleNotRead?: ReactNode
  now: number
  busy: boolean
  problem: PointProblem | null
  commentProblem: PointProblem | null
  /** The last change in words, read out. */
  said: string
  /** Whether the agent can be asked for the changes a decision needs. */
  agentOn: boolean
  /** SCP-6: where the question is put to people; null while that cannot be done. */
  askHref?: string | null
  /** REG-4: what rests on an assumption (`RestsOnIt`). */
  resting?: ReactNode
  /** RUL-4: the bug of a rule that is to be fixed (`FixState`). */
  fixing?: ReactNode
  /** IMP-7: the test that holds what is kept (`TestOfPoint`). */
  holding?: ReactNode
  /** NXT-1: what follows from the decision in other systems (`WhatFollows`). */
  following?: ReactNode
  /** RUL-4: whether rules can be decided now (`specs.rule_decisions`). */
  rulesOn?: boolean
  /** IMP-7: whether oddities can be added and decided now (`specs.oddities`). */
  odditiesOn?: boolean
  /** Whether "Fix the code" files a bug (`specs.tests`). */
  bugsOn?: boolean
  /** OLD-4: the comparison with an old handbook that waits for the same decision: its answers are given here in the words of its list. */
  comparisonHref?: string | null
  onAccept(): void
  /** Gives this point the answer of another one about the same sentence, in the dialog of that answer; null: it has none for this point. */
  onSame?: ((other: OpenPointAlike) => (() => void) | null) | null
  /** Writes the decision to the project's decision log. */
  onLog(): void
  /** Asks the agent for the changes the decision needs. */
  onAskAgent(from: Element): void
  onOpen(dialog: PointDialog): void
  onChange(change: Pick<UpdateOpenPointBody, 'ownerId' | 'dueOn'>): void
  onUnlink(link: OpenPointLink): void
  /** True once it is stored. */
  onComment(body: string): Promise<boolean>
}

export function PointView({ at, detail, me, isGuest = false, rights, members, peopleNotRead, now, busy, problem, commentProblem, said, agentOn, askHref = null, resting = null, fixing = null, holding = null, following = null, rulesOn = true, comparisonHref = null, odditiesOn = true, bugsOn = true, onSame = null, onAccept, onLog, onAskAgent, onOpen, onChange, onUnlink, onComment }: PointViewProps) {
  const { t } = useTranslation()
  const who = useWhoCan()
  const onlyRead = useOnlyReadWords()
  const id = useId()
  const words = useLinkWords()
  const { point, history, log, tests, alike = [] } = detail
  const mayChange = mayChangePoint(rights, me, point)
  // what was decided is opened again first; who relies on it, where it is and until when are not
  const mayChangeLater = odditiesOn && mayChangeAfter(rights, point)
  const assumption = point.kind === 'assumption'
  const question = isQuestion(point)
  const behaviour = point.kind === 'behaviour'
  // a rule that left the text is nothing to decide about any more
  const oddity = point.kind === 'oddity'
  const undecided = waits(point)
  /** Where somebody decided about the same sentence last. */
  const known = alike.find((other) => other.decision !== null)
  /** Decided in the words of the comparison: "the code is right" or "the handbook is right", as in its list. */
  const ofHandbook = comparisonHref !== null && rights.edit && undecided
  const judged = oddity ? odditiesOn : behaviour && rulesOn && point.rule?.now != null
  // also what an agent proposed; of a handbook's differences it first says which of the two is right
  const canJudge = rights.edit && (point.state === 'open' || (point.state === 'proposed' && !ofHandbook)) && judged
  const choices: PointChoice[] = [
    ...(ofHandbook ? HANDBOOK_CHOICES : canJudge ? keepOrFix(point, bugsOn) : []),
    ...(canJudge ? [{ opens: 'unknown', label: 'specs.openPoints.unknown.submit', does: 'specs.openPoints.unknown.intro' } as const] : []),
  ]
  // REG-4 asks for the changes beside what rests on it; what a rule should say becomes the document's text after the fix only
  const asksAgent = point.kind === 'contradiction'
  // of what stays or is to be fixed, the date says until when or by when
  const dueLabel = isOddityKind(point.kind) && point.state === 'decided' ? (point.verdict === 'keep' ? 'specs.oddities.until.keepLabel' : 'specs.oddities.until.fixLabel') : 'specs.openPoints.due.label'
  const mine = point.createdBy === me && point.source === 'person'
  const decided = point.decision
  // the date as someone else set it meanwhile, but never in the place of one that the person is choosing
  const date = useFieldDraft(point.dueOn ?? '')
  const due = date.draft
  // EAS-3: what was begun is there again when the person comes back to the point
  const [comment, setComment] = useUnsentText(unsentComment(point.id))
  const [all, setAll] = useKeptOpen('point-history')
  const shown = all ? history : history.slice(-HISTORY_SHOWN)
  const dueWrong = due === point.dueOn ? null : dueFault(due, now)
  const commentLong = Array.from(comment.trim()).length > OPEN_POINT_LIMITS.commentChars
  return (
    <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]" data-open-point={point.key} data-open-point-state={point.state}>
      <div className="flex min-w-0 flex-col gap-4">
        <header className="flex min-w-0 flex-col gap-2">
          <p className="flex flex-wrap items-center gap-2 text-label-sm">
            <span className="font-mono">{point.key}</span>
            <PointKindBadge point={point} />
            <PointStateBadge state={point.state} label={stateKey(point)} />
          </p>
          <h2 id={`${id}-title`} tabIndex={-1} className="min-w-0 text-xl font-semibold tracking-tight wrap-anywhere outline-none" dir="auto" data-point-heading="">{point.title}</h2>
          {point.note && <p className="min-w-0 whitespace-pre-wrap wrap-anywhere text-label" dir="auto" data-point-note="">{point.note}</p>}
          {ofHandbook && (
            <p className="min-w-0 text-label-sm wrap-anywhere text-foreground/70" data-point-old-difference="">
              {t('specs.openPoints.oldDifference.text')} <ShellLink href={comparisonHref} className={`${SPECS_LINK_WRAP} text-foreground`} data-point-comparison="">{t('specs.openPoints.oldDifference.all')}</ShellLink>
            </p>
          )}
          {point.state === 'proposed' && !ofHandbook && <p className="text-label-sm text-foreground/70">{who(assumption ? (rights.edit ? 'specs.openPoints.assumption.proposedEditor' : 'specs.openPoints.assumption.proposed') : behaviour ? (rights.edit ? 'specs.openPoints.rule.proposedEditor' : 'specs.openPoints.page.proposed') : oddity ? (rights.edit ? 'specs.oddities.proposedEditor' : 'specs.oddities.proposed') : rights.edit ? 'specs.openPoints.page.proposedEditor' : 'specs.openPoints.page.proposed')}</p>}
          {undecided && known && (
            <p className="min-w-0 text-label-sm wrap-anywhere" data-point-alike-known={known.key}>
              {t('specs.openPoints.alike.known')} <ShellLink href={openPointPath(at.orgSlug, at.projectKey, known.number)} className={SPECS_LINK_WRAP}><span className="font-mono">{known.key}</span> <span dir="auto">{known.title}</span></ShellLink>
            </p>
          )}
          {point.state === 'open' && point.verdict === 'unknown' && <p className="text-label-sm" data-point-unknown="">{t(oddity ? 'specs.oddities.unknown' : 'specs.openPoints.rule.unknown')}</p>}
          {/* anyone in the project can be made the owner, and the mail asks them to settle it: say what their role lets them do */}
          {point.state === 'open' && point.ownerId === me && !rights.edit && (rights.comment
            ? <p className="text-label-sm" data-point-owner-comments="">{t('specs.openPoints.page.ownerComments')}</p>
            : <p className="text-label-sm" data-point-owner-reads="">{onlyRead ?? t('specs.openPoints.page.ownerReads')}</p>)}
          {choices.length > 0 && <PointChoices choices={choices} busy={busy} onChoose={onOpen} />}
          <div className="flex flex-wrap gap-2 empty:hidden" data-point-actions="">
            {/* what an agent proposed can be answered at once: "accepted" alone would answer nothing (QAL-1) */}
            {rights.edit && undecided && point.kind === 'contradiction' && !ofHandbook && <PrimaryButton onClick={() => onOpen('decide')} disabled={busy} data-point-action="decide">{t('specs.openPoints.page.decide')}</PrimaryButton>}
            {rights.edit && undecided && assumption && (
              <>
                <PrimaryButton onClick={() => onOpen('confirmed')} disabled={busy} data-point-action="confirm">{t(question ? 'specs.openPoints.question.submit' : 'specs.openPoints.confirm.submit')}</PrimaryButton>
                {!question && <SecondaryButton onClick={() => onOpen('wrong')} disabled={busy} data-point-action="wrong">{t('specs.openPoints.wrong.submit')}</SecondaryButton>}
              </>
            )}
            {rights.edit && point.state === 'proposed' && !ofHandbook && <SecondaryButton onClick={onAccept} disabled={busy} data-point-action="accept">{t('specs.openPoints.page.accept')}</SecondaryButton>}
            {rights.edit && undecided && askHref && <ShellLink href={askHref} className={SECONDARY_BUTTON_CLASS} data-point-action="people">{t('specs.questionSets.askPeople')}</ShellLink>}
            {rights.edit && undecided && <SecondaryButton onClick={() => onOpen('dismissed')} disabled={busy} data-point-action="dismiss">{t('specs.openPoints.dismiss.submit')}</SecondaryButton>}
            {rights.edit && !undecided && <SecondaryButton onClick={() => onOpen('reopened')} disabled={busy} data-point-action="reopen">{t('specs.openPoints.reopen.submit')}</SecondaryButton>}
            {(mayChange || mayChangeLater) && <SecondaryButton onClick={() => onOpen('edit')} disabled={busy} data-point-action="edit">{t(mayChange ? 'specs.openPoints.page.edit' : oddity ? 'specs.oddities.edit.later' : 'specs.oddities.edit.laterRule')}</SecondaryButton>}
          </div>
          <SpecsProblemNotice problem={problem} />
        </header>
        {decided && (
          <section aria-labelledby={`${id}-decision`} className="flex min-w-0 flex-col gap-2 rounded-lg border border-accent p-4" data-point-outcome={point.state}>
            <h3 id={`${id}-decision`} className="text-label font-semibold">{t(point.state === 'decided' && (point.verdict === 'keep' || point.verdict === 'fix') ? (oddity ? ODDITY_TITLES : VERDICT_TITLES)[point.verdict] : question && point.state === 'confirmed' ? 'specs.openPoints.page.answered' : (OUTCOME_KEYS[point.state] ?? 'specs.openPoints.page.dismissed'))}</h3>
            {decided.decision && <p className="min-w-0 whitespace-pre-wrap wrap-anywhere text-label" dir="auto" data-point-decision="">{decided.decision}</p>}
            {decided.reason && <p className="min-w-0 whitespace-pre-wrap wrap-anywhere text-label-sm" dir="auto" data-point-reason="">{t('specs.openPoints.because', { reason: decided.reason })}</p>}
            <p className="text-label-sm text-foreground/70">{t('specs.openPoints.page.decidedBy', { name: decided.byName ?? t('specs.members.unnamed'), day: formatDate(decided.at) })}</p>
            {log && <p className="min-w-0 text-label-sm wrap-anywhere" data-point-log={log.id}>{t('specs.openPoints.log.in')} <ShellLink href={designDocPath(at.orgSlug, at.projectKey, log.name ?? '')} className={SPECS_LINK}><span dir="auto">{log.title}</span></ShellLink></p>}
            {untilKey(point, now) && <p className="text-label-sm"><UntilText point={point} now={now} /></p>}
            {fixing}
            {holding}
            {following}
            {rights.edit && isSettledPoint(point.state) && (!log || (agentOn && asksAgent)) && (
              <div className="flex flex-wrap gap-2">
                {!log && <SecondaryButton onClick={onLog} disabled={busy} data-point-action="log">{t('specs.openPoints.log.write')}</SecondaryButton>}
                {agentOn && asksAgent && <SecondaryButton onClick={(e) => onAskAgent(e.currentTarget)} disabled={busy} data-point-action="changes">{t('specs.openPoints.agent.changes')}</SecondaryButton>}
              </div>
            )}
          </section>
        )}
        <ReliedOnBy point={point} />
        {assumption ? (
          <div className={`${SPECS_SECTION} empty:hidden`}><AssumptionTexts point={point} /></div>
        ) : oddity ? (
          <div className={`${SPECS_SECTION} empty:hidden`}>{(!isGuest || point.hidesCode) && <OddityCode code={point.code} isHidden={point.hidesCode} />}</div>
        ) : behaviour ? (
          <div className="grid min-w-0 items-start gap-4 xl:grid-cols-2">
            <section aria-labelledby={`${id}-rule`} className={SPECS_SECTION}>
              <h3 id={`${id}-rule`} className="text-label font-semibold">{t(detail.tests.length > 0 ? 'specs.openPoints.rule.says' : ruleHeading(point.rule))}</h3>
              <RuleOfPoint point={point} at={at} />
            </section>
            <section aria-labelledby={`${id}-sides`} className={SPECS_SECTION}>
              <h3 id={`${id}-sides`} className="text-label font-semibold">{t('specs.openPoints.rule.against')}</h3>
              <SideCards point={point} at={at} column />
            </section>
          </div>
        ) : (
          <section aria-labelledby={`${id}-sides`} className={SPECS_SECTION}>
            <h3 id={`${id}-sides`} className="text-label font-semibold">{t('specs.openPoints.side.label')}</h3>
            <SideCards point={point} at={at} />
          </section>
        )}
        <AlikeSection at={at} alike={alike} busy={busy} onSame={undecided && rights.edit ? onSame : null} />
        <div className={`${SPECS_SECTION} empty:hidden`}><TestsOfPoint tests={tests} more={detail.moreTests} at={at} /></div>
        <div className={`${SPECS_SECTION} empty:hidden`}>{resting}</div>
        <section aria-labelledby={`${id}-history`} className={SPECS_SECTION}>
          <h3 id={`${id}-history`} className="text-label font-semibold">{t('specs.openPoints.history.title')}</h3>
          {history.length > shown.length && <SecondaryButton className="w-fit" onClick={() => setAll(true)} data-point-history-all="">{t('specs.openPoints.history.earlier', { count: history.length - shown.length })}</SecondaryButton>}
          <ol className="flex min-w-0 flex-col divide-y divide-border" data-point-history={history.length}>
            {shown.map((event) => <HistoryLine key={event.id} event={event} point={point} now={now} />)}
          </ol>
          {rights.comment && (
            <form
              className="flex min-w-0 flex-col gap-2"
              noValidate
              onKeyDown={sendWithKeys}
              onSubmit={(e) => {
                e.preventDefault()
                const body = comment.trim()
                if (!body || commentLong || busy) return
                // what was typed while it was on its way stays
                void onComment(body).then((ok) => ok && unsentOf(unsentComment(point.id), isText)?.trim() === body && setComment(''))
              }}
            >
              <TextArea name="comment" label={t('specs.openPoints.page.comment')} value={comment} busy={false} fault={commentLong ? t('specs.sources.add.tooLong', { max: OPEN_POINT_LIMITS.commentChars }) : null} onChange={setComment} />
              <SpecsProblemNotice problem={commentProblem} />
              <div><SecondaryButton type="submit" disabled={busy || comment.trim() === '' || commentLong} data-point-comment-send="">{t('specs.openPoints.page.commentSend')}</SecondaryButton></div>
            </form>
          )}
        </section>
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        <section aria-label={t('specs.openPoints.page.details')} className={SIDE}>
          <div className="flex min-w-0 flex-col gap-1">
            {mayChange ? (
              <>
                <label htmlFor={`${id}-owner`} className="text-label-sm font-medium">{t('specs.openPoints.owner.label')}</label>
                <select id={`${id}-owner`} value={point.ownerId ?? ''} disabled={busy} onChange={(e) => onChange({ ownerId: e.target.value || null })} className={FIELD} data-point-owner-select="">
                  <OwnerOptions members={members} me={me} value={point.ownerId ?? ''} valueName={point.ownerName} others={rights.edit} />
                </select>
                {peopleNotRead}
              </>
            ) : (
              <>
                <span className="text-label-sm font-medium">{t('specs.openPoints.owner.label')}</span>
                <span className="min-w-0 text-label-sm wrap-anywhere" data-point-owner="">{point.ownerId ? <PersonName name={point.ownerName} /> : t('specs.openPoints.owner.nobody')}</span>
              </>
            )}
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            {mayChange || mayChangeLater ? (
              <form
                className="flex min-w-0 flex-col gap-1"
                noValidate
                onSubmit={(e) => {
                  e.preventDefault()
                  if (dueWrong || due === (point.dueOn ?? '')) return
                  date.send(due)
                  onChange({ dueOn: due || null })
                }}
              >
                <label htmlFor={`${id}-due`} className="text-label-sm font-medium">{t(dueLabel)}</label>
                <div className="flex min-w-0 gap-2">
                  <input id={`${id}-due`} type="date" min={today(now)} value={due} disabled={busy} aria-invalid={dueWrong ? true : undefined} aria-describedby={`${id}-due-said`} onChange={(e) => date.type(e.target.value)} className={FIELD} data-point-due-input="" />
                  {due !== (point.dueOn ?? '') && <SecondaryButton type="submit" disabled={busy || dueWrong !== null} data-point-due-save="">{t('specs.openPoints.save')}</SecondaryButton>}
                </div>
                <p id={`${id}-due-said`} className="text-label-sm">{dueWrong ? <span className="text-destructive">{t(dueWrong)}</span> : mayChangeLater ? null : <DueText point={point} now={now} />}</p>
              </form>
            ) : (
              <>
                <span className="text-label-sm font-medium">{t(dueLabel)}</span>
                <span className="text-label-sm">{point.dueOn ? untilKey(point, now) ? <UntilText point={point} now={now} /> : <DueText point={point} now={now} /> : t('specs.openPoints.due.none')}</span>
              </>
            )}
          </div>
          <p className="min-w-0 text-label-sm wrap-anywhere text-foreground/70">{t(point.source === 'agent' ? 'specs.openPoints.page.proposedOn' : 'specs.openPoints.page.addedBy', { name: point.createdByName ?? t('specs.members.unnamed'), day: formatDate(point.createdAt) })}</p>
        </section>
        <section aria-labelledby={`${id}-links`} className={SIDE}>
          <h3 id={`${id}-links`} className="text-label font-semibold">{t('specs.openPoints.links.title')}</h3>
          {point.links.length === 0 && <p className="text-label-sm text-foreground/70">{t('specs.openPoints.links.none')}</p>}
          {point.links.length > 0 && (
            <ul className="flex min-w-0 flex-col divide-y divide-border" data-point-links={point.links.length}>
              {point.links.map((link) => {
                const { name, note, href } = words(link, at)
                return (
                  <li key={link.id} className="flex min-w-0 items-start justify-between gap-2 py-2 text-label-sm first:pt-0" data-point-link-kind={link.kind}>
                    <span className="flex min-w-0 flex-col">
                      {href ? <ShellLink href={href} className="min-w-0 rounded-sm wrap-anywhere underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"><span dir="auto">{name}</span></ShellLink> : <span className="min-w-0 wrap-anywhere" dir="auto">{name}</span>}
                      {note && <span className="line-clamp-3 min-w-0 wrap-anywhere text-foreground/70" dir="auto">{note}</span>}
                    </span>
                    {(rights.edit || (rights.comment && mine)) && <SecondaryButton className="h-8 shrink-0 px-2 text-label-sm" onClick={() => onUnlink(link)} disabled={busy} aria-label={t('specs.openPoints.links.removeOf', { name })} data-point-unlink="">{t('common.remove')}</SecondaryButton>}
                  </li>
                )
              })}
            </ul>
          )}
          {rights.comment && point.links.length < OPEN_POINT_LIMITS.links && <div><SecondaryButton onClick={() => onOpen('link')} disabled={busy} data-point-action="link">{t('specs.openPoints.links.add')}</SecondaryButton></div>}
        </section>
      </div>
      <p className="sr-only" role="status" data-point-said="">{said}</p>
    </div>
  )
}

type Loaded = { status: 'loading' } | { status: 'ready'; detail: OpenPointDetail } | { status: 'gone' } | { status: 'error'; error: unknown }

interface PointProps {
  org: CurrentOrg
  project: SpecProjectDetail
  number: number
  client: SpecsClient
  /** What was read of it beforehand, while the one before was open (EAS-3). */
  first: OpenPointDetail | null
  /** The person came here from another one: its title is read next. */
  takesFocus: boolean
  onDetail(detail: OpenPointDetail): void
  /** It is not there, or not for this person. */
  onGone(): void
}

/** One point and everything that can be done with it. */
function Point({ org, project, number, client, first, takesFocus, onDetail, onGone }: PointProps) {
  const { t } = useTranslation()
  const me = useSession().session?.user.id ?? ''
  const [state, setState] = useState<Loaded>(first ? { status: 'ready', detail: first } : { status: 'loading' })
  const [dialog, setDialog] = useState<PointDialog | null>(null)
  const [unlinking, setUnlinking] = useState<OpenPointLink | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<PointProblem | null>(null)
  const [commentProblem, setCommentProblem] = useState<PointProblem | null>(null)
  const [said, setSaid] = useState('')
  const running = useRef(false)
  const reads = useRef(0)
  /** An open dialog has the words from when it was opened, whatever the page read since. */
  const version = useRef(new HeldVersion<string>())
  /** The difference that a dialog in the words of its comparison is about. */
  const asked = useRef<OpenPointDetail['oldDifference']>(null)
  /** The answer of another point that the dialog starts with. */
  const taken = useRef<SameAnswer | null>(null)
  /** A change went through that may take away the button it was made with. */
  const changed = useRef(false)
  const on = useFlag('specs.open_points', org.orgId)
  const agentOn = usePointsAgent(org.orgId, project).changes
  const rulesOn = useFlag('specs.rule_decisions', org.orgId)
  const bugsOn = useFlag('specs.tests', org.orgId)
  const odditiesOn = useFlag('specs.oddities', org.orgId)
  const peopleOn = useFlag(QUESTION_SETS_FLAG, org.orgId)
  const oldSpecsOn = useFlag('specs.old_specs', org.orgId) && !seesLess(project) && project.guest !== true
  const members = useMembers(org, project.id, client)
  const peopleNotRead = <PeopleNotRead client={client} orgId={org.orgId} projectId={project.id} />
  const specs = useSpecsByName(org.orgId, project.id, client)
  const mayMakeItems = on && project.allowed.includes('workItem.write')
  const rights: PointRights = on ? pointRights(project.allowed) : { comment: false, edit: false }
  const at: Place = { orgId: org.orgId, orgSlug: org.slug, projectKey: project.key }
  const params = { orgId: org.orgId, projectId: project.id, number }
  const words = useLinkWords()

  const load = useCallback(
    async (quiet: boolean) => {
      const mine = ++reads.current
      try {
        const detail = await client.call('specs.openPoints.get', { params: { orgId: org.orgId, projectId: project.id, number } })
        if (mine === reads.current) setState({ status: 'ready', detail })
      } catch (error) {
        if (mine !== reads.current) return
        const found = pointProblem(error)
        if (found.gone || found.notAllowed) setState({ status: 'gone' })
        // a quiet read that failed leaves the page as it is
        else if (!quiet) setState({ status: 'error', error })
      }
    },
    [client, number, org.orgId, project.id],
  )
  const wasRead = useRef(first !== null)
  useEffect(() => {
    void load(wasRead.current)
    return () => {
      reads.current += 1
    }
  }, [load])
  const shown = state.status === 'ready' ? state.detail : null
  useEffect(() => {
    if (shown) onDetail(shown)
  }, [shown, onDetail])
  const isGone = state.status === 'gone'
  useEffect(() => {
    if (isGone) onGone()
  }, [isGone, onGone])
  useProjectEventsOf(org.orgId, project.id, (event) => event.type === 'open_point.changed', () => void load(true))
  // After every commit, not after a time: only once the dialog has left the page is it known where the focus went. A
  // button that is gone with the point's state cannot take it back, so the point's title does
  useEffect(() => {
    if (!changed.current || dialog !== null || unlinking !== null) return
    changed.current = false
    if (isFocusLost()) document.querySelector<HTMLElement>('[data-point-heading]')?.focus()
  })

  /** What a write answered is newer than any read on its way. */
  const show = (detail: OpenPointDetail) => {
    reads.current += 1
    setState({ status: 'ready', detail })
  }
  /** Someone was faster: the point as it is now, then its history. */
  const showCurrent = (current: OpenPoint) => {
    version.current.told(current.updatedAt)
    setState((now) => (now.status === 'ready' ? { status: 'ready', detail: { ...now.detail, point: current } } : now))
    void load(true)
  }
  /** Sends one change at a time. Throws what the server refused, after the page shows the point as it is now. */
  async function change(send: () => Promise<OpenPointDetail>): Promise<OpenPointDetail> {
    try {
      const detail = await send()
      show(detail)
      return detail
    } catch (error) {
      const { current, gone, stale } = pointProblem(error)
      if (current) showCurrent(current)
      else if (gone || stale) void load(true)
      throw error
    }
  }
  /** A change without a dialog; true when it went through. */
  async function run(send: () => Promise<OpenPointDetail>, done: string, tell: (p: PointProblem | null) => void = setProblem): Promise<boolean> {
    if (running.current) return false
    running.current = true
    setBusy(true)
    tell(null)
    setSaid('')
    try {
      await change(send)
      setSaid(done)
      return true
    } catch (error) {
      tell(pointProblem(error))
      return false
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  const comments = useRef<Submitter<string, OpenPointDetail> | null>(null)
  comments.current ??= new Submitter((body: string, idempotencyKey) => client.call('specs.openPoints.comment', { params, body: { body } }, { idempotencyKey }), createIdempotencyKey)

  useShownAs(state.status === 'ready' ? state.detail.point.title : null)
  const isThere = state.status === 'ready'
  useEffect(() => {
    const heading = document.querySelector<HTMLElement>('[data-point-heading]')
    if (isThere && takesFocus && !isBusyElsewhere(heading)) heading?.focus({ preventScroll: true })
    // once, when it comes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isThere])
  if (state.status === 'gone') return null
  if (state.status === 'loading') return <SkeletonRows rows={3} label={t('specs.openPoints.loading')} />
  if (state.status === 'error') return <SpecsProblemNotice problem={pointProblem(state.error)} onRetry={() => { setState({ status: 'loading' }); void load(false) }} />
  const { detail } = state
  const { point } = detail
  const comparison = oldSpecsOn ? detail.oldDifference : null
  const alike: AlikeOfPoint | undefined = detail.alike && { points: detail.alike, rulesOn, bugsOn }
  const openDialog = (next: PointDialog, start: SameAnswer | null = null) => {
    // held while the dialog is open: a decision of somebody else takes it from the page, and the answer says so
    asked.current = comparison
    taken.current = start
    setProblem(null)
    setDialog(next)
  }
  const sameAs = (other: OpenPointAlike) => {
    if (!waits(point) || (point.kind === 'behaviour' && !rulesOn)) return null
    const same = sameAnswer(point, other, { isOldDifference: comparison !== null, reason: t('specs.openPoints.alike.reasonAs', { key: other.key, reason: other.decision?.reason ?? '' }) })
    return same && (() => openDialog(same.dialog, same.start))
  }
  const updatedAt = version.current.of(point.updatedAt, dialog !== null)
  const decide = (body: Outcome, idempotencyKey: string) => change(() => client.call('specs.openPoints.decide', { params, body: { ...body, updatedAt } }, { idempotencyKey }))
  const update = (body: TextChange | Pick<UpdateOpenPointBody, 'ownerId' | 'dueOn'>) =>
    sendUnlessSo(body, () => client.call('specs.openPoints.update', { params, body: { ...body, updatedAt } }), () => client.call('specs.openPoints.get', { params }))
  const done = (what: string) => {
    setDialog(null)
    setProblem(null)
    setSaid(what)
    changed.current = true
  }
  const close = () => setDialog(null)
  /** A button that is gone once its change went through. */
  const press = (send: (idempotencyKey: string) => Promise<OpenPointDetail>, words: string) => {
    const idempotencyKey = createIdempotencyKey()
    void run(async () => {
      const detail = await send(idempotencyKey)
      changed.current = true
      return detail
    }, words)
  }
  return (
    <>
      <PointView
        at={at}
        detail={detail}
        me={me}
        isGuest={project.guest === true}
        rights={rights}
        members={members}
        peopleNotRead={peopleNotRead}
        now={serverNow()}
        busy={busy}
        problem={problem}
        commentProblem={commentProblem}
        said={said}
        agentOn={agentOn}
        askHref={peopleOn && !org.personal && !seesLess(project) ? questionSetPath(org.slug, project.key, null, startSearch({ from: 'point', number })) : null}
        rulesOn={rulesOn}
        odditiesOn={odditiesOn}
        bugsOn={bugsOn}
        comparisonHref={comparison && `${oldSpecsPlanPath(org.slug, project.key, comparison.planId)}${oldSpecsSearch({ show: 'differs' })}`}
        resting={point.kind === 'assumption' && <RestsOnIt client={client} at={at} projectId={project.id} point={point} mayEdit={rights.edit} mayMakeItems={mayMakeItems} />}
        fixing={
          <FixState
            point={point}
            at={at}
            busy={busy}
            onFileBug={rights.edit && (point.kind === 'oddity' ? odditiesOn : rulesOn) && bugsOn ? () => press((idempotencyKey) => client.call('specs.openPoints.fileBug', { params, body: { updatedAt: point.updatedAt } }, { idempotencyKey }), t('specs.openPoints.said.bugFiled')) : null}
            onPromote={bugsOn && mayMakeItems ? () => press(async () => {
              await client.call('specs.testBugs.linkWorkItem', { params: { orgId: org.orgId, bugId: point.fix!.bug!.id }, body: { create: true, seen: point.fix!.bug!.workItems.map((item) => item.id) } })
              return client.call('specs.openPoints.get', { params })
            }, t('specs.openPoints.said.promoted')) : null}
            onWording={on && rulesOn && project.allowed.includes('document.suggest') ? () => press(async (idempotencyKey) => (await client.call('specs.openPoints.suggestWording', { params }, { idempotencyKey })).point, t('specs.openPoints.said.wording')) : null}
          />
        }
        following={point.decision !== null && <WhatFollows client={client} at={{ orgId: org.orgId, projectId: project.id, orgSlug: org.slug, projectKey: project.key }} of={{ from: 'decision', pointId: point.id }} />}
        holding={
          <TestOfPoint
            point={point}
            at={at}
            busy={busy}
            onMake={odditiesOn && mayMakeItems ? () => press((idempotencyKey) => client.call('specs.openPoints.holdTest', { params, body: { updatedAt: point.updatedAt } }, { idempotencyKey }), t('specs.oddities.said.test')) : null}
          />
        }
        onLog={() => press((idempotencyKey) => client.call('specs.openPoints.log', { params, body: { updatedAt: point.updatedAt } }, { idempotencyKey }), t('specs.openPoints.said.logged'))}
        onAskAgent={(from) => void askAboutPoints({ orgId: org.orgId, projectId: project.id }, t('specs.openPoints.agent.changesRequest', { key: point.key }), null, from)}
        onAccept={() => press((idempotencyKey) => client.call('specs.openPoints.decide', { params, body: { outcome: 'accepted', updatedAt: point.updatedAt } }, { idempotencyKey }), t('specs.openPoints.said.accepted'))}
        onOpen={openDialog}
        onSame={sameAs}
        onChange={(body) => void run(() => update(body), t('specs.openPoints.said.saved'))}
        onUnlink={setUnlinking}
        onComment={(body) =>
          run(
            async () => {
              const outcome = await comments.current!.submit(body)
              if (outcome.kind === 'done') return outcome.value
              throw outcome.kind === 'failed' ? outcome.error : new Error('busy')
            },
            t('specs.openPoints.said.commented'),
            setCommentProblem,
          )
        }
      />
      {dialog === 'decide' && <DecideDialog point={point} alike={alike} start={taken.current} onClose={close} onSend={decide} onDone={() => done(t('specs.openPoints.said.decided'))} />}
      {(dialog === 'confirmed' || dialog === 'wrong') && <CheckedDialog outcome={dialog} point={point} onClose={close} onSend={decide} onDone={() => done(t(dialog === 'confirmed' ? (isQuestion(point) ? 'specs.openPoints.said.answered' : 'specs.openPoints.said.confirmed') : 'specs.openPoints.said.wrong'))} />}
      {(dialog === 'dismissed' || dialog === 'reopened') && <ReasonDialog outcome={dialog} point={point} alike={alike} onClose={close} onSend={decide} onDone={() => done(t(dialog === 'dismissed' ? 'specs.openPoints.said.dismissed' : 'specs.openPoints.said.reopened'))} />}
      {dialog === 'keep' && <KeepRuleDialog point={point} odditiesOn={odditiesOn} alike={alike} start={taken.current} onClose={close} onSend={decide} onDone={() => done(t(point.kind === 'oddity' ? 'specs.oddities.said.kept' : 'specs.openPoints.said.kept'))} />}
      {dialog === 'fix' && <FixRuleDialog point={point} bugsOn={bugsOn} odditiesOn={odditiesOn} alike={alike} start={taken.current} onClose={close} onSend={decide} onDone={(next) => done(t(next.point.fix?.bug ? 'specs.openPoints.said.toFixBug' : 'specs.openPoints.said.toFix', { bug: next.point.fix?.bug?.key ?? '' }))} />}
      {(dialog === 'code' || dialog === 'handbook' || dialog === 'expert') && asked.current && (
        <OldDifferenceDialog
          client={client}
          params={{ orgId: org.orgId, projectId: project.id, planId: asked.current.planId }}
          outcome={dialog}
          chosen={[asked.current.id]}
          alike={alike}
          startReason={taken.current?.reason}
          onLeaveOut={close}
          onClose={close}
          onStale={() => void load(true)}
          onDecided={(answer, expert) => {
            void load(true)
            done(answer.others.length > 0 ? t('specs.openPoints.oldDifference.other') : t(OLD_DIFFERENCE_SAID[dialog], { name: expert ?? t('specs.members.unnamed') }))
          }}
        />
      )}
      {dialog === 'unknown' && <UnknownRuleDialog point={point} members={members} peopleNotRead={peopleNotRead} me={me} onClose={close} onSend={decide} onDone={() => done(t('specs.openPoints.said.unknown'))} />}
      {dialog === 'edit' && isOddityKind(point.kind) && odditiesOn && <EditOddityDialog client={client} at={at} projectId={project.id} point={point} isGuest={project.guest === true} onClose={close} onSend={(body) => change(() => update(body))} onDone={() => done(t('specs.openPoints.said.saved'))} />}
      {dialog === 'edit' && !(isOddityKind(point.kind) && odditiesOn) && <EditDialog point={point} onClose={close} onSend={(body) => change(() => update(body))} onDone={() => done(t('specs.openPoints.said.saved'))} />}
      {dialog === 'link' && (
        <LinkDialog
          client={client}
          at={at}
          projectId={project.id}
          point={point}
          specs={specs}
          onClose={close}
          onLinked={(next) => {
            show(next)
            done(t('specs.openPoints.said.linked'))
          }}
        />
      )}
      {unlinking && (
        <ConfirmDialog
          name="unlink-open-point"
          title={t('specs.openPoints.links.removeTitle')}
          description={<p className="wrap-anywhere">{t('specs.openPoints.links.removeIntro', { name: words(unlinking, at).name })}</p>}
          confirmLabel={t('common.remove')}
          busyLabel={t('specs.openPoints.saving')}
          onClose={() => setUnlinking(null)}
          describe={(error) => {
            const { key, values } = pointProblem(error)
            return { key, ...(values ? { values } : {}) }
          }}
          onConfirm={async () => {
            await change(() => client.call('specs.openPoints.unlink', { params: { ...params, linkId: unlinking.id } }))
            setUnlinking(null)
            done(t('specs.openPoints.said.unlinked'))
          }}
        />
      )}
    </>
  )
}

/** EAS-3: the point, and the way through the list that it is in. */
function WalkedPoint({ org, project, number, client }: { org: CurrentOrg; project: SpecProjectDetail; number: number; client: SpecsClient }) {
  const { t } = useTranslation()
  const key = `OP-${number}`
  const search = useShellSearch()
  const [open, setOpen] = useState<OpenPoint | null>(null)
  // a link has no list in its address: an oddity is gone through with the others of its kind
  const isOddity = open?.kind === 'oddity' && open.number === number
  const { walk, state, list, back } = usePointsWalk(client, org, project, key, search === '' && isOddity ? '?view=oddities' : search)
  const { look } = walk
  useProjectEventsOf(org.orgId, project.id, (event) => event.type === 'open_point.changed', () => void look())
  const onDetail = useCallback((detail: OpenPointDetail) => {
    setOpen(detail.point)
    walk.knows(pointRef(detail.point), detail)
  }, [walk])
  const at: Place = { orgId: org.orgId, orgSlug: org.slug, projectKey: project.key }
  const odditiesOn = useFlag('specs.oddities', org.orgId)
  const [first] = useState(key)
  const [gone, setGone] = useState<string | null>(null)
  const onGone = useCallback(() => setGone(key), [key])
  if (gone === key) return <NotFoundPage />
  const isOfOddities = odditiesOn && (list.view === 'oddities' || (search === '' && isOddity))
  const isEmpty = state.place !== null && state.place.total === 0
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="openPoints">
      <div className="flex min-w-0 flex-col gap-4">
        <PointsNav at={at} current={open?.kind === 'oddity' ? 'oddities' : 'points'} />
        <div className="@container min-w-0">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 pointer-coarse:gap-y-2.5">
            <ShellLink href={back} className="w-fit text-label-sm underline underline-offset-2" data-points-back="">{t(isOfOddities ? 'specs.oddities.page.back' : 'specs.openPoints.page.back')}</ShellLink>
            {!isEmpty && <WalkSteps state={state} label={t(isOfOddities ? 'specs.oddities.title' : 'specs.openPoints.title')} title={open?.number === number ? open.title : null} onPress={(way) => walk.press(way)} />}
          </div>
        </div>
        <WalkNote state={state} onPress={(way) => walk.press(way)} onLook={() => void look()} />
        <Point key={number} org={org} project={project} number={number} client={client} first={walk.take(key)} takesFocus={key !== first} onDetail={onDetail} onGone={onGone} />
      </div>
    </ProjectFrame>
  )
}

export default function OpenPointPage({ projectKey, number, client = platform }: { projectKey: string; number: number; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <WalkedPoint key={`${org.orgId}:${project.id}`} org={org} project={project} number={number} client={client} />} />
}
