/**
 * RUL-4: the three answers about a rule that looks wrong. **Keep the rule**: it stays as it is, with the reason.
 * **Fix the code**: the code is wrong; what is right goes into a bug, and the document keeps what the product does today.
 * **Not known yet**: somebody finds out until a date. Each shows the rule as its document has it now, and the first two
 * send those words along: when they changed meanwhile, the dialog says so and shows the new ones.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { OPEN_POINT_LIMITS, type OpenPoint } from '@nexgile/platform-client'
import { ruleKey } from '@nexgile/spec-model/feature-rules'
import { Shell, TextArea, tooLong, useSend, type DialogProps, type Outcome } from './dialogs'
import { today } from './model'
import { FIELD, OwnerOptions, type Members } from './parts'
import { RuleWords } from './RuleOfPoint'

const L = OPEN_POINT_LIMITS

/** The rule in the words of now, which the answer is about. */
function TodayRule({ point }: { point: OpenPoint }) {
  const { t } = useTranslation()
  const { rule } = point
  if (!rule) return null
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-md border border-border bg-sunken p-3" data-decide-rule="">
      <span className="text-label-sm font-medium">{t('specs.openPoints.rule.today')}</span>
      <RuleWords rule={{ ref: rule.ref, text: rule.now ?? rule.text }} />
    </div>
  )
}

const wordsOfNow = (point: OpenPoint): string => point.rule?.now ?? point.rule?.text ?? ''

export function KeepRuleDialog({ point, onClose, onSend, onDone }: DialogProps<Outcome>) {
  const { t } = useTranslation()
  const { busy, problem, send } = useSend({ onSend, onDone })
  const [reason, setReason] = useState('')
  const [tried, setTried] = useState(false)
  const fault = reason.trim() === '' ? t('specs.openPoints.reasonMissing') : tooLong(reason, L.reasonChars) ? t('specs.sources.add.tooLong', { max: L.reasonChars }) : null
  return (
    <Shell
      name="keep-rule"
      title={t('specs.openPoints.keep.title', { key: point.key })}
      intro={t('specs.openPoints.keep.intro')}
      submit={t('specs.openPoints.keep.submit')}
      busy={busy}
      problem={problem}
      onClose={onClose}
      onSubmit={() => {
        setTried(true)
        if (!fault) void send({ outcome: 'keep', rule: wordsOfNow(point), reason: reason.trim() })
      }}
    >
      <TodayRule point={point} />
      <TextArea name="reason" label={t('specs.openPoints.reason')} hint={t('specs.openPoints.keep.reasonHint')} value={reason} fault={tried ? fault : null} busy={busy} autoFocus onChange={setReason} />
    </Shell>
  )
}

export function FixRuleDialog({ point, bugsOn, onClose, onSend, onDone }: DialogProps<Outcome> & { bugsOn: boolean }) {
  const { t } = useTranslation()
  const { busy, problem, send } = useSend({ onSend, onDone })
  const now = wordsOfNow(point)
  /** Null while nobody typed: the field follows the rule's words, also when they change meanwhile. */
  const [typed, setTyped] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [tried, setTried] = useState(false)
  const right = typed ?? now
  const faults = {
    right: right.trim() === '' ? t('specs.openPoints.fixRule.rightMissing') : ruleKey(right) === ruleKey(now) ? t('specs.openPoints.fixRule.same') : tooLong(right, L.decisionChars) ? t('specs.sources.add.tooLong', { max: L.decisionChars }) : null,
    reason: reason.trim() === '' ? t('specs.openPoints.reasonMissing') : tooLong(reason, L.reasonChars) ? t('specs.sources.add.tooLong', { max: L.reasonChars }) : null,
  }
  const open = point.fix?.bug && (point.fix.bug.status === 'unresolved' || point.fix.bug.status === 'planned') ? point.fix.bug : null
  return (
    <Shell
      name="fix-rule"
      title={t('specs.openPoints.fixRule.title', { key: point.key })}
      intro={open ? t('specs.openPoints.fixRule.introBug', { bug: open.key }) : t(bugsOn ? 'specs.openPoints.fixRule.intro' : 'specs.openPoints.fixRule.introNoBugs')}
      submit={t('specs.openPoints.fixRule.submit')}
      busy={busy}
      problem={problem}
      onClose={onClose}
      onSubmit={() => {
        setTried(true)
        if (!faults.right && !faults.reason) void send({ outcome: 'fix', rule: now, right: right.trim(), reason: reason.trim() })
      }}
    >
      <TodayRule point={point} />
      <TextArea name="right" label={t('specs.openPoints.fixRule.right')} hint={t('specs.openPoints.fixRule.rightHint')} value={right} fault={tried ? faults.right : null} busy={busy} autoFocus onChange={setTyped} />
      <TextArea name="reason" label={t('specs.openPoints.reason')} hint={t('specs.openPoints.reasonHint')} value={reason} fault={tried ? faults.reason : null} busy={busy} onChange={setReason} />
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
    due: dueOn === '' ? t('specs.openPoints.unknown.dueMissing') : dueOn < today(Date.now()) ? t('specs.openPoints.add.dueOver') : null,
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
          <input id={`${id}-due`} type="date" min={today(Date.now())} value={dueOn} disabled={busy} onChange={(e) => setDueOn(e.target.value)} className={FIELD} {...said('due')} data-unknown-due="" />
          {fault('due')}
        </div>
      </div>
      <TextArea name="reason" label={t('specs.openPoints.unknown.reason')} hint={t('specs.sources.add.optional')} value={reason} fault={tried ? faults.reason : null} busy={busy} onChange={setReason} />
    </Shell>
  )
}
