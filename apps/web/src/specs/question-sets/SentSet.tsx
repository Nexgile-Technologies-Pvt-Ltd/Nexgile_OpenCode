/**
 * A set of questions that was sent (SCP-6): how far each person is, who gave a question back and who would know, and
 * what the sender does about it: remind somebody, ask somebody else, take somebody out, another last day, close it early.
 * What was asked stays as it is; **Copy for another role** starts a new set with the same questions. Once the project's system was
 * switched off (`readOnly`) nothing of it can be done, and a set that was never sent is read here too.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AskedPerson, QuestionSet, QuestionSetList } from '@nexgile/platform-client'
import { unlessGone } from '../specs-errors'
import { formatDate } from '../../format'
import { memberQuestionsPath } from '../../guest/paths'
import { PrimaryButton, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { nameProps } from '../../shell/display'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { dayWords } from '../deputies/model'
import { useOneAction } from '../hooks/useOneAction'
import { useOrgPeople } from '../hooks/useOrgPeople'
import { questionAnswersPath, questionSetPath } from '../paths'
import { ProgressBar } from '../rule-checks/ProgressBar'
import { AskSomebodyDialog, UntilDialog } from './dialogs'
import { answersSearch, ASKED_WORDS, dayOf, GAP_WORDS, KIND_WORDS, questionSetsProblem } from './model'
import { Heading, SetStateBadge, useSetFacts, useWords, type SetsClient } from './parts'
import type { Place } from './SetFields'
import { startSearch } from './start'

const CELL = 'px-3 py-2 align-top max-md:block max-md:px-0 max-md:py-0.5'
const HEAD = 'px-3 py-2 text-start font-medium text-foreground/70'

type Dialog = { kind: 'ask'; questionIds: string[] } | { kind: 'until' } | { kind: 'close' } | { kind: 'remove'; person: AskedPerson } | null

export interface SentSetProps {
  set: QuestionSet
  /** The project can only be read. */
  readOnly?: boolean
  /** Who looks at it: they may be among those who are asked. */
  me: string | null
  around: QuestionSetList
  at: Place
  orgId: string
  projectId: string
  client: SetsClient
  onSet(set: QuestionSet): void
  onSaid(words: string): void
  onStale(): void
}

export function SentSet({ set, readOnly = false, me, around, at, orgId, projectId, client, onSet, onSaid, onStale }: SentSetProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const locale = i18n.language || 'en'
  const [dialog, setDialog] = useState<Dialog>(null)
  const members = useOrgPeople(client, orgId, dialog?.kind === 'ask')
  const action = useOneAction(questionSetsProblem)
  const facts = useSetFacts()
  const params = { orgId, projectId, setId: set.id }
  const open = set.state === 'open' && !readOnly
  const wasSent = set.sentAt !== null
  const nameOf = (p: AskedPerson) => p.name ?? p.email ?? t('specs.members.unnamed')
  const day = set.dueOn ? dayWords(set.dueOn, locale) : null
  const changed = (next: QuestionSet, words: string) => {
    onSet(next)
    onSaid(words)
    setDialog(null)
  }
  /** What is refused because the set moved on shows the set as it is now. */
  const problemOf = (error: unknown) => {
    const problem = questionSetsProblem(error)
    if (problem.stale || problem.gone) onStale()
    return problem
  }
  const remind = (p: AskedPerson) =>
    void action.run(async () => {
      try {
        changed(await client.call('specs.questionSets.remind', { params: { ...params, personId: p.id } }), t('specs.questionSets.said.reminded', { name: nameOf(p) }))
      } catch (error) {
        problemOf(error)
        throw error
      }
    })
  const byId = new Map(set.items.map((q) => [q.id, q]))
  const people = new Map(set.asks.map((p) => [p.id, p]))
  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-6" data-sent-set={set.state}>
      <Heading
        id={`${id}-title`}
        title={<span {...nameProps(set.title, 200)} dir="auto" />}
        actions={
          <>
            {wasSent && <ShellLink href={questionAnswersPath(at.orgSlug, at.projectKey, answersSearch({ setId: set.id, show: 'all' }))} className={SECONDARY_BUTTON_CLASS} data-set-answers="">{t('specs.questionSets.answers.open')}</ShellLink>}
            {!readOnly && <ShellLink href={questionSetPath(at.orgSlug, at.projectKey, null, startSearch({ from: 'copy', setId: set.id }))} className={SECONDARY_BUTTON_CLASS} data-set-copy="">{t('specs.questionSets.copy')}</ShellLink>}
          </>
        }
      >
        <p className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm text-foreground/70">
          <SetStateBadge state={set.state} />
          <span className="min-w-0 wrap-anywhere" dir="auto">{(set.closed?.early ? facts({ ...set, closed: null }, null) : facts(set, day)).join(' · ')}</span>
        </p>
        {set.closed && <p className="text-label-sm text-foreground/70" data-set-closed={set.closed.early ? 'early' : 'over'}>{t(set.closed.early ? 'specs.questionSets.closedEarly' : 'specs.questionSets.closedOver', { date: formatDate(set.closed.at, { locale }) })}</p>}
        {set.sentAt && <p className="text-label-sm text-foreground/70">{set.sentByName ? t('specs.questionSets.sentBy', { name: set.sentByName, date: formatDate(set.sentAt, { locale }) }) : t('specs.questionSets.sentOn', { date: formatDate(set.sentAt, { locale }) })}</p>}
      </Heading>
      <SpecsProblemNotice problem={action.problem} />
      <section aria-labelledby={`${id}-people`} className="flex min-w-0 flex-col gap-3">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <h3 id={`${id}-people`} className="text-label-lg font-semibold">{t('specs.questionSets.people.title')}</h3>
          <div className="flex min-w-0 flex-wrap gap-2">
            {open && <PrimaryButton onClick={() => setDialog({ kind: 'ask', questionIds: set.items.map((q) => q.id) })} data-ask-somebody="">{t('specs.questionSets.ask.open')}</PrimaryButton>}
            {!readOnly && <SecondaryButton onClick={() => setDialog({ kind: 'until' })} data-set-until="">{t(open ? 'specs.questionSets.until.open' : 'specs.questionSets.until.again')}</SecondaryButton>}
            {open && <SecondaryButton onClick={() => setDialog({ kind: 'close' })} data-set-close="">{t('specs.questionSets.close.open')}</SecondaryButton>}
          </div>
        </div>
        {wasSent && <ProgressBar done={set.answers} of={set.asked} label={t('specs.questionSets.progress')} text={t('specs.questionSets.counts.answers', { count: set.asked, done: set.answers })} />}
        {wasSent && <p className="text-label-sm text-foreground/70" data-set-answered={set.answers}>{t('specs.questionSets.counts.answers', { count: set.asked, done: set.answers })}</p>}
        {set.asks.length === 0 ? <p className="text-label-sm text-foreground/70" data-set-people="0">{t(GAP_WORDS.no_people)}</p> : <div className={`${SPECS_PANEL} min-w-0 overflow-hidden`}>
          <table className="spec-list-table w-full border-collapse text-label-sm max-md:block max-md:px-3" data-set-people={set.asks.length}>
            <thead className="max-md:sr-only">
              <tr>
                <th scope="col" className={HEAD}>{t('specs.questionSets.table.person')}</th>
                <th scope="col" className={HEAD}>{t('specs.questionSets.table.state')}</th>
                <th scope="col" className={HEAD}>{t('specs.questionSets.table.answered')}</th>
                <th scope="col" className={HEAD}><span className="sr-only">{t('specs.questionSets.table.actions')}</span></th>
              </tr>
            </thead>
            <tbody className="max-md:block">
              {set.asks.map((p) => (
                <tr key={p.id} className="border-t border-border max-md:block max-md:py-3 max-md:first:border-t-0" data-asked={p.userId ?? p.email ?? p.id} data-asked-state={p.state}>
                  <th scope="row" className={`${CELL} text-start font-medium wrap-anywhere`}>
                    <span dir="auto">{nameOf(p)}</span>
                    {p.outside && <span className="block font-normal text-foreground/70 break-all">{p.name && p.email ? t('specs.questionSets.people.outsideAt', { email: p.email }) : t('specs.questionSets.people.outside')}</span>}
                    {p.passedByName && <span className="block font-normal text-foreground/70">{t('specs.questionSets.passedBy', { name: p.passedByName })}</span>}
                    {open && p.state !== 'gone' && me !== null && p.userId === me && <ShellLink href={memberQuestionsPath(at.orgSlug, set.id)} className="block w-fit font-normal underline underline-offset-2" data-set-mine="">{t('specs.questionSets.mine.open')}</ShellLink>}
                  </th>
                  <td className={CELL}>
                    {t(ASKED_WORDS[p.state])}
                    {p.remindedAt && p.state !== 'done' && <span className="block text-foreground/70">{t('specs.questionSets.remindedOn', { date: formatDate(p.remindedAt, { locale }) })}</span>}
                  </td>
                  <td className={CELL}><span className="text-foreground/70 md:hidden">{t('specs.questionSets.table.answered')}: </span>{t('specs.questionSets.counts.of', { done: p.answered, all: p.questions })}</td>
                  <td className={`${CELL} md:text-end`}>
                    {open && p.state !== 'gone' && (
                      <span className="flex flex-wrap gap-2 md:justify-end">
                        {p.state !== 'done' && (p.remindedAt === null || dayOf(Date.parse(p.remindedAt)) !== dayOf(serverNow())) && <SecondaryButton className="px-3" disabled={action.busy} aria-label={t('specs.questionSets.remind.of', { name: nameOf(p) })} onClick={() => remind(p)} data-asked-remind="">{t('specs.questionSets.remind.open')}</SecondaryButton>}
                        <SecondaryButton className="px-3" disabled={action.busy} aria-label={t('specs.questionSets.takeOut.of', { name: nameOf(p) })} onClick={() => setDialog({ kind: 'remove', person: p })} data-asked-remove="">{t('specs.questionSets.takeOut.open')}</SecondaryButton>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>}
      </section>
      {set.passed.length > 0 && (
        <section aria-labelledby={`${id}-passed`} className="flex min-w-0 flex-col gap-2">
          <h3 id={`${id}-passed`} className="text-label-lg font-semibold">{t('specs.questionSets.passed.title')}</h3>
          <ul className={`${SPECS_PANEL} divide-y divide-border text-label-sm`} data-set-passed={set.passed.length}>
            {set.passed.map((x) => {
              const person = people.get(x.personId)
              return (
                <li key={`${x.personId}:${x.questionId}`} className="flex min-w-0 flex-wrap items-start justify-between gap-2 p-3">
                  <div className="min-w-0 flex-1 basis-60">
                    <p id={`${id}-passed-${x.questionId}-${x.personId}`} className="font-medium wrap-anywhere" dir="auto">{byId.get(x.questionId)?.text}</p>
                    <p className="text-foreground/70 wrap-anywhere">{t(x.who ? 'specs.questionSets.passed.to' : 'specs.questionSets.passed.by', { name: person ? nameOf(person) : t('specs.members.unnamed'), who: x.who ?? '' })}</p>
                    {x.note && <p className="text-foreground/70 wrap-anywhere" dir="auto">{x.note}</p>}
                  </div>
                  {open && <SecondaryButton className="px-3" onClick={() => setDialog({ kind: 'ask', questionIds: [x.questionId] })} aria-describedby={`${id}-passed-${x.questionId}-${x.personId}`} data-passed-ask={x.questionId}>{t('specs.questionSets.ask.open')}</SecondaryButton>}
                </li>
              )
            })}
          </ul>
        </section>
      )}
      <section aria-labelledby={`${id}-questions`} className="flex min-w-0 flex-col gap-2">
        <h3 id={`${id}-questions`} className="text-label-lg font-semibold">{t('specs.questionSets.form.questions')}</h3>
        {set.intro && <p className="max-w-3xl text-label-sm whitespace-pre-wrap text-foreground/70 wrap-anywhere" dir="auto">{set.intro}</p>}
        {set.items.length === 0 ? <p className="text-label-sm text-foreground/70" data-set-questions="0">{t(GAP_WORDS.no_questions)}</p> : <SetQuestions items={set.items} />}
      </section>
      {dialog?.kind === 'ask' && (
        <AskSomebodyDialog
          set={set}
          questionIds={dialog.questionIds}
          members={members}
          outside={around.outside}
          onClose={() => setDialog(null)}
          onAsk={async (body) => changed(await client.call('specs.questionSets.addPerson', { params, body }), t('specs.questionSets.said.asked'))}
        />
      )}
      {dialog?.kind === 'until' && (
        <UntilDialog set={set} onClose={() => setDialog(null)} onSave={async (dueOn) => changed(await client.call('specs.questionSets.until', { params, body: { dueOn } }), t('specs.questionSets.said.until', { date: dayWords(dueOn, locale) }))} />
      )}
      {dialog?.kind === 'close' && (
        <ConfirmDialog
          name="close-question-set"
          title={t('specs.questionSets.close.title')}
          description={t(set.answers < set.asked ? 'specs.questionSets.close.missing' : 'specs.questionSets.close.text')}
          confirmLabel={t('specs.questionSets.close.open')}
          busyLabel={t('specs.questionSets.close.busy')}
          describe={problemOf}
          onClose={() => setDialog(null)}
          onConfirm={async () => changed(await client.call('specs.questionSets.close', { params }), t('specs.questionSets.said.closed'))}
        />
      )}
      {dialog?.kind === 'remove' && (
        <ConfirmDialog
          name="remove-asked"
          danger
          title={t('specs.questionSets.takeOut.title', { name: nameOf(dialog.person) })}
          description={t(dialog.person.answered > 0 ? 'specs.questionSets.takeOut.answered' : 'specs.questionSets.takeOut.text')}
          confirmLabel={t('specs.questionSets.takeOut.open')}
          busyLabel={t('specs.questionSets.takeOut.busy')}
          describe={problemOf}
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            const now = await unlessGone(client.call('specs.questionSets.removePerson', { params: { ...params, personId: dialog.person.id } }))
            if (now) return changed(now, t('specs.questionSets.said.takenOut', { name: nameOf(dialog.person) }))
            onStale()
            setDialog(null)
          }}
        />
      )}
    </section>
  )
}

/** What was asked, to read. */
export function SetQuestions({ items }: { items: QuestionSet['items'] }) {
  const { t } = useTranslation()
  const { list, oneOf } = useWords()
  return (
    <ol className={`${SPECS_PANEL} divide-y divide-border text-label-sm`} data-set-questions={items.length}>
      {items.map((q, i) => (
        <li key={q.id} className="min-w-0 p-3">
          <p className="font-medium wrap-anywhere" dir="auto">{i + 1}. {q.text}</p>
          <p className="text-foreground/70 wrap-anywhere">{t(KIND_WORDS[q.kind])}{q.options.length > 0 && <span dir="auto">: {q.kind === 'choice' ? oneOf(q.options) : list(q.options)}</span>}{q.unit && <span dir="auto"> ({q.unit})</span>}</p>
          {q.help && <p className="whitespace-pre-wrap text-foreground/70 wrap-anywhere" dir="auto">{q.help}</p>}
        </li>
      ))}
    </ol>
  )
}
