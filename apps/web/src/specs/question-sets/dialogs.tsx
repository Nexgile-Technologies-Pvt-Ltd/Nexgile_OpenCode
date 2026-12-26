/** The dialogs of questions for people (SCP-6): sending sets, another last day, and somebody else who is asked. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AskPersonBody, Member, QuestionSet, QuestionSetList, QuestionSetSummary } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import { PersonInput, type PeopleLoad } from '../components/PersonPicker'
import { describedBy, FIELD, Labelled } from '../demands/parts'
import { useOneAction } from '../hooks/useOneAction'
import { daysToAnswer, GAP_WORDS, gapsBesideDate, lacksDate, looksLikeEmail, questionSetsProblem } from './model'

/** The last day of an answer, with what is wrong with it once somebody tried. */
function DayField({ value, busy, tried, label, hint, onChange }: { value: string; busy: boolean; tried: boolean; label: string; hint: string; onChange(day: string): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [days] = useState(() => daysToAnswer(serverNow()))
  const fault = tried ? dayFault(value) : null
  return (
    <Labelled id={`${id}-day`} label={label} hint={hint} fault={fault ? t(fault) : null}>
      <input id={`${id}-day`} type="date" min={days.min} max={days.max} value={value} disabled={busy} onChange={(e) => onChange(e.target.value)} className={`${FIELD} w-fit max-w-full aria-[invalid]:border-destructive`} {...describedBy(`${id}-day`, { hint, fault })} data-set-day="" />
    </Labelled>
  )
}
export function dayFault(day: string, now = serverNow()): string | null {
  const { min, max } = daysToAnswer(now)
  if (day === '') return 'specs.questionSets.form.dayMissing'
  return day < min ? 'specs.questionSets.form.dayOver' : day > max ? 'specs.questionSets.form.dayFar' : null
}

export interface SendSetsDialogProps {
  sets: ReadonlyArray<Pick<QuestionSetSummary, 'id' | 'title' | 'forRole' | 'questions' | 'people' | 'gaps' | 'dueOn'>>
  onClose(): void
  onSend(dueOn: string | null): Promise<void>
}

/** Sends one set or several in one step. A set that lacks questions or people is named, and nothing can be sent with it. */
export function SendSetsDialog({ sets, onClose, onSend }: SendSetsDialogProps) {
  const { t } = useTranslation()
  const { busy, problem, run } = useOneAction(questionSetsProblem)
  const needsDay = sets.some((s) => lacksDate(s.gaps))
  const [day, setDay] = useState(() => daysToAnswer(serverNow()).usual)
  const [tried, setTried] = useState(false)
  const lacking = sets.filter((s) => gapsBesideDate(s.gaps).length > 0)
  const people = sets.reduce((n, s) => n + s.people, 0)
  return (
    <SettingsDialog
      name="send-question-sets"
      title={t('specs.questionSets.send.title', { count: sets.length })}
      description={<p>{lacking.length > 0 ? t('specs.questionSets.send.lacking') : t('specs.questionSets.send.intro', { count: people })}</p>}
      wide
      scrollBody
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        if (lacking.length > 0) return
        setTried(true)
        if (needsDay && dayFault(day)) return
        void run(() => onSend(needsDay ? day : null))
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy} autoFocus={lacking.length > 0}>{t(lacking.length > 0 ? 'specs.questionSets.send.back' : 'specs.project.cancel')}</SecondaryButton>
          {lacking.length === 0 && <PrimaryButton type="submit" autoFocus={!needsDay} disabled={busy} aria-disabled={busy} data-set-send-confirm="">{t(busy ? 'specs.questionSets.send.busy' : 'specs.questionSets.send.submit')}</PrimaryButton>}
        </>
      }
    >
      <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border text-label-sm" data-set-send={sets.length}>
        {(lacking.length > 0 ? lacking : sets).map((s) => (
          <li key={s.id} className="min-w-0 px-3 py-2">
            <span className="block font-medium wrap-anywhere" dir="auto">{s.title}</span>
            <span className="text-foreground/70">
              {lacking.length > 0
                ? gapsBesideDate(s.gaps).map((g) => t(GAP_WORDS[g])).join(' ')
                : `${t('specs.questionSets.counts.questions', { count: s.questions })} · ${t('specs.questionSets.counts.people', { count: s.people })}`}
            </span>
          </li>
        ))}
      </ul>
      {lacking.length === 0 && needsDay && <DayField value={day} busy={busy} tried={tried} label={t('specs.questionSets.form.due')} hint={t(sets.length > 1 ? 'specs.questionSets.send.dayOfThose' : 'specs.questionSets.form.dueHint')} onChange={setDay} />}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

export function UntilDialog({ set, onClose, onSave }: { set: Pick<QuestionSet, 'title' | 'dueOn' | 'state'>; onClose(): void; onSave(dueOn: string): Promise<void> }) {
  const { t } = useTranslation()
  const { busy, problem, run } = useOneAction(questionSetsProblem)
  const [day, setDay] = useState(() => (set.dueOn && !dayFault(set.dueOn) ? set.dueOn : daysToAnswer(serverNow()).usual))
  const [tried, setTried] = useState(false)
  const again = set.state === 'closed'
  return (
    <SettingsDialog
      name="question-set-until"
      title={t(again ? 'specs.questionSets.until.again' : 'specs.questionSets.until.title')}
      description={<p>{t(again ? 'specs.questionSets.until.againIntro' : 'specs.questionSets.until.intro')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setTried(true)
        if (!dayFault(day)) void run(() => onSave(day))
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-set-until-save="">{t(busy ? 'specs.questionSets.form.saving' : 'specs.questionSets.form.save')}</PrimaryButton>
        </>
      }
    >
      <DayField value={day} busy={busy} tried={tried} label={t('specs.questionSets.form.due')} hint={t('specs.questionSets.form.dueHint')} onChange={setDay} />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

export interface AskSomebodyDialogProps {
  set: Pick<QuestionSet, 'items' | 'asks'>
  /** The questions that are chosen when it opens: all of them, or the ones somebody gave back. */
  questionIds: readonly string[]
  members: PeopleLoad
  outside: QuestionSetList['outside']
  onClose(): void
  onAsk(body: AskPersonBody): Promise<void>
}

/** Another person for questions that are out already: all of them, or some. */
export function AskSomebodyDialog({ set, questionIds, members, outside, onClose, onAsk }: AskSomebodyDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, run } = useOneAction(questionSetsProblem)
  const [who, setWho] = useState<'member' | 'outside'>('member')
  const [person, setPerson] = useState<Member | null>(null)
  const [email, setEmail] = useState('')
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set(questionIds))
  const [tried, setTried] = useState(false)
  // somebody who was taken out can be asked again
  const there = new Set(set.asks.flatMap((a) => (a.userId && a.state !== 'gone' ? [a.userId] : [])))
  const noPerson = who === 'member' ? person === null : !looksLikeEmail(email)
  const emailFault = tried && who === 'outside' && noPerson ? t('specs.questionSets.people.noEmail') : null
  return (
    <SettingsDialog
      name="ask-somebody"
      title={t('specs.questionSets.ask.title')}
      wide
      scrollBody
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setTried(true)
        if (noPerson || chosen.size === 0) return
        const some = chosen.size === set.items.length ? {} : { questionIds: [...chosen] }
        void run(() => onAsk(who === 'member' ? { userId: person!.userId, ...some } : { email: email.trim(), ...some }))
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-ask-somebody-send="">{t(busy ? 'specs.questionSets.send.busy' : 'specs.questionSets.ask.submit')}</PrimaryButton>
        </>
      }
    >
      {outside === 'yes' && (
        <fieldset className="flex min-w-0 flex-wrap gap-x-4 gap-y-1" disabled={busy}>
          <legend className="mb-1 text-label-sm font-medium">{t('specs.questionSets.ask.who')}</legend>
          {(['member', 'outside'] as const).map((w) => (
            <label key={w} className="flex min-w-0 items-center gap-2 text-label-sm">
              <input type="radio" name={`${id}-who`} checked={who === w} onChange={() => setWho(w)} data-ask-who={w} />
              {t(w === 'member' ? 'specs.questionSets.ask.member' : 'specs.questionSets.ask.outside')}
            </label>
          ))}
        </fieldset>
      )}
      {who === 'member' ? (
        <PersonInput<Member> people={members} exclude={there} busy={busy} label={t('specs.questionSets.people.member')} value={person} onChange={setPerson} {...(tried && noPerson ? { problem: t('specs.questionSets.ask.noPerson') } : {})} />
      ) : (
        <Labelled id={`${id}-email`} label={t('specs.questionSets.people.email')} hint={t('specs.questionSets.people.emailHint')} fault={emailFault}>
          <input id={`${id}-email`} type="email" inputMode="email" autoComplete="off" value={email} disabled={busy} onChange={(e) => setEmail(e.target.value)} className={`${FIELD} aria-[invalid]:border-destructive`} {...describedBy(`${id}-email`, { hint: id, fault: emailFault })} data-ask-email="" />
        </Labelled>
      )}
      <fieldset className="flex min-w-0 flex-col gap-1" disabled={busy} aria-describedby={tried && chosen.size === 0 ? `${id}-none` : undefined}>
        <legend className="mb-1 text-label-sm font-medium">{t('specs.questionSets.ask.which')}</legend>
        {set.items.map((q) => (
          <label key={q.id} className="flex min-w-0 items-start gap-2 text-label-sm">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={chosen.has(q.id)}
              onChange={(e) => {
                const next = new Set(chosen)
                if (e.target.checked) next.add(q.id)
                else next.delete(q.id)
                setChosen(next)
              }}
              data-ask-question={q.id}
            />
            <span className="min-w-0 wrap-anywhere" dir="auto">{q.text}</span>
          </label>
        ))}
        {tried && chosen.size === 0 && <p id={`${id}-none`} role="alert" className="text-label-sm text-destructive">{t('specs.questionSets.ask.noQuestion')}</p>}
      </fieldset>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
