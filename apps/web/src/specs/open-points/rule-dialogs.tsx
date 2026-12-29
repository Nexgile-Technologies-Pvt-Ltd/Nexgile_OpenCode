/**
 * RUL-4: the three answers about a rule that looks wrong. **Keep the rule**: it stays as it is, with the reason.
 * **Fix the code**: the code is wrong; what is right goes into a bug, and the document keeps what the product does today.
 * **Not known yet**: somebody finds out until a date. Each shows the rule as its document has it now, and the first two
 * send those words along: when they changed meanwhile, the dialog says so and shows the new ones.
 *
 * IMP-7: the same three answers about an oddity, which is no rule: they show what the product does. While `specs.oddities`
 * is on, the first two also ask who relies on it, and until when it stays or by when it is fixed.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { OPEN_POINT_LIMITS, type OpenPoint } from '@nexgile/platform-client'
import { ruleKey } from '@nexgile/spec-model/feature-rules'
import { ruleWords } from '@nexgile/spec-model/rule-values'
import { useAnswered } from './AlikePoints'
import { Shell, TextArea, tooLong, useSend, type AnswerProps, type DialogProps, type Outcome } from './dialogs'
import { dueFault, today } from './model'
import { FIELD, OwnerOptions, type Members } from './parts'
import { isAheadOfCode, ruleHeading, RuleWords } from './RuleOfPoint'
import { serverNow } from '../../server-clock'

const L = OPEN_POINT_LIMITS

/** The rule in the words of now, or what an oddity is: what the answer is about. */
function TodayRule({ point }: { point: OpenPoint }) {
  const { t } = useTranslation()
  const { rule } = point
  if (!rule && point.kind !== 'oddity') return null
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-md border border-border bg-sunken p-3" data-decide-rule="">
      <span className="text-label-sm font-medium">{t(ruleHeading(rule))}</span>
      <RuleWords rule={rule ? { ref: rule.ref, text: rule.now ?? rule.text } : { ref: null, text: point.title }} />
    </div>
  )
}

const wordsOfNow = (point: OpenPoint): string => point.rule?.now ?? point.rule?.text ?? ''
/** The words the server compares with the rule's own; an oddity has none. */
const ruleSent = (point: OpenPoint): { rule?: string } => (point.kind === 'oddity' ? {} : { rule: wordsOfNow(point) })

const dayWords = (day: string, t: (key: string) => string): string | null => {
  const fault = dueFault(day, serverNow())
  return fault && t(fault)
}

/** IMP-7: who relies on it and the date, in both dialogs that decide. What the point has already stands in the first field. */
function useRelied(point: OpenPoint, asks: boolean) {
  const { t } = useTranslation()
  const [reliedOnBy, setReliedOnBy] = useState(point.reliedOnBy ?? '')
  const [until, setUntil] = useState('')
  const who = reliedOnBy.trim()
  return {
    values: { reliedOnBy, until, setReliedOnBy, setUntil },
    faults: asks ? { who: tooLong(who, L.reliedOnByChars) ? t('specs.sources.add.tooLong', { max: L.reliedOnByChars }) : null, until: dayWords(until, t) } : { who: null, until: null },
    body: asks ? { ...(who !== (point.reliedOnBy ?? '') ? { reliedOnBy: who || null } : {}), ...(until ? { dueOn: until } : {}) } : {},
  }
}

function ReliedFields({ relied, label, tried, busy }: { relied: ReturnType<typeof useRelied>; label: string; tried: boolean; busy: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const { values, faults } = relied
  const wrong = tried && faults.until !== null
  return (
    <>
      <TextArea name="relied-on-by" rows={2} label={t('specs.oddities.reliedOnBy.label')} hint={t('specs.oddities.reliedOnBy.hint')} value={values.reliedOnBy} fault={tried ? faults.who : null} busy={busy} onChange={values.setReliedOnBy} />
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={id} className="text-label-sm font-medium">{label}</label>
        <input id={id} type="date" min={today(serverNow())} value={values.until} disabled={busy} aria-invalid={wrong ? true : undefined} aria-describedby={`${wrong ? `${id}-fault ` : ''}${id}-hint`} onChange={(e) => values.setUntil(e.target.value)} className={`${FIELD} sm:max-w-60`} data-decide-until="" />
        {wrong && <p id={`${id}-fault`} role="alert" className="text-label-sm text-destructive">{faults.until}</p>}
        <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{t('specs.sources.add.optional')}</p>
      </div>
    </>
  )
}

export function KeepRuleDialog({ point, odditiesOn = false, alike, start = null, onClose, onSend, onDone }: DialogProps<Outcome> & AnswerProps & { odditiesOn?: boolean }) {
  const { t } = useTranslation()
  const oddity = point.kind === 'oddity'
  const relied = useRelied(point, odditiesOn)
  const { busy, problem, send } = useSend({ onSend, onDone })
  const [reason, setReason] = useState(start?.reason ?? '')
  const [tried, setTried] = useState(false)
  const too = useAnswered(alike, () => 'stays', busy)
  const fault = reason.trim() === '' ? t('specs.openPoints.reasonMissing') : tooLong(reason, L.reasonChars) ? t('specs.sources.add.tooLong', { max: L.reasonChars }) : null
  return (
    <Shell
      name="keep-rule"
      title={t(oddity ? 'specs.oddities.keep.title' : 'specs.openPoints.keep.title', { key: point.key })}
      intro={t(oddity ? 'specs.oddities.keep.intro' : 'specs.openPoints.keep.intro')}
      submit={too.submit(t(oddity ? 'specs.oddities.keep.submit' : 'specs.openPoints.keep.submit'))}
      busy={busy}
      problem={problem}
      onClose={onClose}
      onSubmit={() => {
        setTried(true)
        if (!fault && !relied.faults.who && !relied.faults.until) void send({ outcome: 'keep', ...ruleSent(point), reason: reason.trim(), ...relied.body, ...too.also })
      }}
    >
      <TodayRule point={point} />
      <TextArea name="reason" label={t('specs.openPoints.reason')} hint={t(oddity ? 'specs.oddities.keep.reasonHint' : 'specs.openPoints.keep.reasonHint')} value={reason} fault={tried ? fault : null} busy={busy} autoFocus onChange={setReason} />
      {too.fields}
      {odditiesOn && <ReliedFields relied={relied} label={t('specs.oddities.until.keepLabel')} tried={tried} busy={busy} />}
    </Shell>
  )
}

export function FixRuleDialog({ point, bugsOn, odditiesOn = false, alike, start = null, onClose, onSend, onDone }: DialogProps<Outcome> & AnswerProps & { bugsOn: boolean; odditiesOn?: boolean }) {
  const { t } = useTranslation()
  const oddity = point.kind === 'oddity'
  const relied = useRelied(point, odditiesOn)
  const { busy, problem, send } = useSend({ onSend, onDone })
  // what is right starts with the words of a rule; an oddity's say what the product does, never what it should do
  const now = oddity ? '' : ruleWords(wordsOfNow(point))
  /** The rule was given its words after its lines of code were read: they can be right already, and the code is to follow. */
  const ahead = isAheadOfCode(point.rule)
  /** Null while nobody typed: the field follows the rule's words, also when they change meanwhile. */
  const [typed, setTyped] = useState<string | null>(start?.text || null)
  const [reason, setReason] = useState(start?.reason ?? '')
  const [tried, setTried] = useState(false)
  const right = typed ?? now
  const too = useAnswered(alike, () => 'right', busy, right)
  const faults = {
    right: right.trim() === '' ? t('specs.openPoints.fixRule.rightMissing') : !ahead && ruleKey(right) === ruleKey(oddity ? point.title : now) ? t(oddity ? 'specs.oddities.fix.same' : 'specs.openPoints.fixRule.same') : tooLong(right, L.decisionChars) ? t('specs.sources.add.tooLong', { max: L.decisionChars }) : null,
    reason: reason.trim() === '' ? t('specs.openPoints.reasonMissing') : tooLong(reason, L.reasonChars) ? t('specs.sources.add.tooLong', { max: L.reasonChars }) : null,
  }
  const open = point.fix?.bug && (point.fix.bug.status === 'unresolved' || point.fix.bug.status === 'planned') ? point.fix.bug : null
  return (
    <Shell
      name="fix-rule"
      title={t(oddity ? 'specs.oddities.fix.title' : 'specs.openPoints.fixRule.title', { key: point.key })}
      intro={open ? t(oddity ? 'specs.oddities.fix.introBug' : ahead ? 'specs.openPoints.fixRule.introAheadBug' : 'specs.openPoints.fixRule.introBug', { bug: open.key }) : t(oddity ? (bugsOn ? 'specs.oddities.fix.intro' : 'specs.oddities.fix.introNoBugs') : bugsOn ? (ahead ? 'specs.openPoints.fixRule.introAhead' : 'specs.openPoints.fixRule.intro') : ahead ? 'specs.openPoints.fixRule.introAheadNoBugs' : 'specs.openPoints.fixRule.introNoBugs')}
      submit={too.submit(t('specs.openPoints.fixRule.submit'))}
      busy={busy}
      problem={problem}
      onClose={onClose}
      onSubmit={() => {
        setTried(true)
        if (!faults.right && !faults.reason && !relied.faults.who && !relied.faults.until) void send({ outcome: 'fix', ...ruleSent(point), right: right.trim(), reason: reason.trim(), ...relied.body, ...too.also })
      }}
    >
      <TodayRule point={point} />
      <TextArea name="right" label={t('specs.openPoints.fixRule.right')} hint={t(oddity ? 'specs.oddities.fix.rightHint' : ahead ? 'specs.openPoints.fixRule.rightHintAhead' : 'specs.openPoints.fixRule.rightHint')} value={right} fault={tried ? faults.right : null} busy={busy} autoFocus onChange={setTyped} />
      <TextArea name="reason" label={t('specs.openPoints.reason')} hint={t('specs.openPoints.reasonHint')} value={reason} fault={tried ? faults.reason : null} busy={busy} onChange={setReason} />
      {too.fields}
      {odditiesOn && <ReliedFields relied={relied} label={t('specs.oddities.until.fixLabel')} tried={tried} busy={busy} />}
    </Shell>
  )
}

export function UnknownRuleDialog({ point, members, me, onClose, onSend, onDone }: DialogProps<Outcome> & { members: Members; me: string }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, send } = useSend({ onSend, onDone })
  const [ownerId, setOwnerId] = useState(point.ownerId ?? '')
  const [dueOn, setDueOn] = useState(point.dueOn ?? '')
  const [reason, setReason] = useState('')
  const [tried, setTried] = useState(false)
  const faults = {
    owner: ownerId === '' ? t('specs.openPoints.unknown.ownerMissing') : null,
    due: dueOn === '' ? t('specs.openPoints.unknown.dueMissing') : dayWords(dueOn, t),
    reason: tooLong(reason, L.reasonChars) ? t('specs.sources.add.tooLong', { max: L.reasonChars }) : null,
  }
  const said = (name: 'owner' | 'due') => (tried && faults[name] ? { 'aria-invalid': true as const, 'aria-describedby': `${id}-${name}-fault` } : {})
  const fault = (name: 'owner' | 'due') => tried && faults[name] && <p id={`${id}-${name}-fault`} role="alert" className="text-label-sm text-destructive">{faults[name]}</p>
  return (
    <Shell
      name="unknown-rule"
      title={t('specs.openPoints.unknown.title', { key: point.key })}
      intro={t('specs.openPoints.unknown.intro')}
      submit={t('specs.openPoints.unknown.submit')}
      busy={busy}
      problem={problem}
      onClose={onClose}
      onSubmit={() => {
        setTried(true)
        if (faults.owner || faults.due || faults.reason) return
        void send({ outcome: 'unknown', ownerId, dueOn, ...(reason.trim() ? { reason: reason.trim() } : {}) })
      }}
    >
      <TodayRule point={point} />
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-owner`} className="text-label-sm font-medium">{t('specs.openPoints.unknown.owner')}</label>
          <select id={`${id}-owner`} autoFocus value={ownerId} disabled={busy} onChange={(e) => setOwnerId(e.target.value)} className={FIELD} {...said('owner')} data-unknown-owner="">
            <OwnerOptions members={members} me={me} value={ownerId} valueName={point.ownerName} others />
          </select>
          {fault('owner')}
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-due`} className="text-label-sm font-medium">{t('specs.openPoints.unknown.due')}</label>
          <input id={`${id}-due`} type="date" min={today(serverNow())} value={dueOn} disabled={busy} onChange={(e) => setDueOn(e.target.value)} className={FIELD} {...said('due')} data-unknown-due="" />
          {fault('due')}
        </div>
      </div>
      <TextArea name="reason" label={t('specs.openPoints.unknown.reason')} hint={t('specs.sources.add.optional')} value={reason} fault={tried ? faults.reason : null} busy={busy} onChange={setReason} />
    </Shell>
  )
}
