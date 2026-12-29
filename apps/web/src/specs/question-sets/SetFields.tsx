/**
 * The form of a set of questions that is not sent yet (SCP-6): what it is called and whom it is for, the introduction,
 * the questions in their order, the people, and the last day of an answer. A new set and a draft share it.
 */
import { serverNow } from '../../server-clock'
import { byTitle, namesApart } from '../by-name'
import { SPECS_LIST } from '../components/specs-styles'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react'
import { ANSWER_PLACE, QUESTION_SET_LIMITS, type QuestionKind, type QuestionSetList } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../components/parts'
import { PersonToList, type PeopleLoad } from '../components/PersonPicker'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { describedBy, FIELD, Labelled, SELECT } from '../demands/parts'
import { openPointPath } from '../paths'
import { PersonalDataHint } from '../personal-data/PersonalDataHint'
import { daysToAnswer, KIND_WORDS, KINDS, looksLikeEmail, newQuestion, personKey, type Fault, type FormFaults, type FormPerson, type QuestionField, type QuestionForm, type SetForm } from './model'

const L = QUESTION_SET_LIMITS
/** Of a field that has a hint under it. */
const hinted = (id: string, fault: string | null) => describedBy(id, { hint: id, fault })

export interface Place {
  orgSlug: string
  projectKey: string
}

export interface SetFieldsProps {
  form: SetForm
  faults: FormFaults
  busy: boolean
  at: Place
  people: PeopleLoad
  /** What the list says of the project: whether people outside can be asked, and the requirements documents. */
  around: Pick<QuestionSetList, 'outside' | 'documents'>
  onChange(form: SetForm): void
}

export function SetFields({ form, faults, busy, at, people, around, onChange }: SetFieldsProps) {
  const { t } = useTranslation()
  const id = useId()
  const [days] = useState(() => daysToAnswer(serverNow()))
  const say = (fault: Fault | undefined) => (fault ? t(fault.key, fault.values) : null)
  const put = (over: Partial<SetForm>) => onChange({ ...form, ...over })
  const change = (key: string, over: Partial<QuestionForm>) => put({ questions: form.questions.map((q) => (q.key === key ? { ...q, ...over } : q)) })
  /** The focus goes along with a question that is added or moved, and to a neighbour of one that is taken out, with the render that shows it. */
  const goTo = useRef<string | null>(null)
  const focus = (key: string | undefined, what: string) => {
    goTo.current = key ? `[data-question="${key}"] ${what}` : '[data-question-add]'
  }
  useEffect(() => {
    if (goTo.current === null) return
    document.querySelector<HTMLElement>(goTo.current)?.focus()
    goTo.current = null
  })
  const add = () => {
    const q = newQuestion(form.questions.length > 0 ? { kind: form.questions.at(-1)!.kind } : {})
    put({ questions: [...form.questions, q] })
    focus(q.key, '[data-question-field="text"]')
  }
  const move = (index: number, by: 1 | -1) => {
    const questions = [...form.questions]
    const [q] = questions.splice(index, 1)
    questions.splice(index + by, 0, q!)
    put({ questions })
    focus(q!.key, index + by === 0 ? '[data-question-down]' : index + by === questions.length - 1 ? '[data-question-up]' : by === 1 ? '[data-question-down]' : '[data-question-up]')
  }
  const remove = (index: number) => {
    const questions = form.questions.filter((_, i) => i !== index)
    put({ questions })
    focus(questions[Math.min(index, questions.length - 1)]?.key, '[data-question-field="text"]')
  }
  return (
    <div className="flex min-w-0 max-w-3xl flex-col gap-6" data-set-fields="">
      <div className="flex min-w-0 flex-col gap-4">
        <Labelled id={`${id}-title`} label={t('specs.questionSets.form.title')} hint={t('specs.questionSets.form.titleHint')} fault={say(faults.title)}>
          <input id={`${id}-title`} type="text" dir="auto" autoComplete="off" value={form.title} disabled={busy} onChange={(e) => put({ title: e.target.value })} className={`${FIELD} aria-[invalid]:border-destructive`} {...hinted(`${id}-title`, say(faults.title))} data-set-field="title" />
        </Labelled>
        <Labelled id={`${id}-role`} label={t('specs.questionSets.form.role')} hint={t('specs.questionSets.form.roleHint')} fault={say(faults.forRole)}>
          <input id={`${id}-role`} type="text" dir="auto" autoComplete="off" value={form.forRole} disabled={busy} onChange={(e) => put({ forRole: e.target.value })} className={`${FIELD} aria-[invalid]:border-destructive`} {...hinted(`${id}-role`, say(faults.forRole))} data-set-field="forRole" />
        </Labelled>
        <Labelled id={`${id}-intro`} label={t('specs.questionSets.form.intro')} hint={t('specs.questionSets.form.introHint')} fault={say(faults.intro)}>
          <textarea id={`${id}-intro`} rows={3} dir="auto" value={form.intro} disabled={busy} onChange={(e) => put({ intro: e.target.value })} className={`${FIELD} aria-[invalid]:border-destructive`} {...hinted(`${id}-intro`, say(faults.intro))} data-set-field="intro" />
          <PersonalDataHint text={form.intro} onHide={(intro) => put({ intro })} />
        </Labelled>
      </div>
      <section aria-labelledby={`${id}-questions`} className="flex min-w-0 flex-col gap-3">
        <h3 id={`${id}-questions`} className="text-label-lg font-semibold">{t('specs.questionSets.form.questions')}</h3>
        <p className="text-label-sm text-foreground/70">{t('specs.questionSets.form.questionsHint')}</p>
        <ol className="flex min-w-0 flex-col gap-3" data-set-questions={form.questions.length}>
          {form.questions.map((q, index) => (
            <QuestionFields
              key={q.key}
              question={q}
              index={index}
              of={form.questions.length}
              faults={faults.questions.get(q.key) ?? {}}
              busy={busy}
              at={at}
              documents={around.documents}
              say={say}
              onChange={(over) => change(q.key, over)}
              onMove={(by) => move(index, by)}
              onRemove={() => remove(index)}
            />
          ))}
        </ol>
        {form.questions.length < L.questions ? (
          <SecondaryButton className="w-fit" onClick={add} disabled={busy} data-question-add="">{t('specs.questionSets.form.add')}</SecondaryButton>
        ) : (
          <p className="text-label-sm text-foreground/70">{t('specs.questionSets.form.full', { max: L.questions })}</p>
        )}
      </section>
      <PeopleFields people={form.people} members={people} outside={around.outside} busy={busy} onChange={(next) => put({ people: next })} />
      <Labelled id={`${id}-due`} label={t('specs.questionSets.form.due')} hint={t('specs.questionSets.form.dueHint')} fault={say(faults.dueOn)}>
        <input id={`${id}-due`} type="date" min={days.min} max={days.max} value={form.dueOn} disabled={busy} onChange={(e) => put({ dueOn: e.target.value })} className={`${FIELD} w-fit max-w-full aria-[invalid]:border-destructive`} {...hinted(`${id}-due`, say(faults.dueOn))} data-set-field="dueOn" />
      </Labelled>
    </div>
  )
}

interface QuestionFieldsProps {
  question: QuestionForm
  index: number
  of: number
  faults: Partial<Record<QuestionField, Fault>>
  busy: boolean
  at: Place
  documents: QuestionSetList['documents']
  say(fault: Fault | undefined): string | null
  onChange(over: Partial<QuestionForm>): void
  onMove(by: 1 | -1): void
  onRemove(): void
}

const ICON = 'inline-flex size-9 items-center justify-center rounded-md border border-border bg-background hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50'

function QuestionFields({ question: q, index, of, faults, busy, at, documents, say, onChange, onMove, onRemove }: QuestionFieldsProps) {
  const { t } = useTranslation()
  const id = useId()
  const n = index + 1
  const choose = q.kind === 'choice' || q.kind === 'choices'
  // what is wrong in there has to be seen
  const [more, setMore] = useState(q.help !== '' || q.becomes !== '' || q.documentId !== '')
  const open = more || Boolean(faults.help ?? faults.becomes)
  const own = (field: QuestionField) => hinted(`${id}-${field}`, say(faults[field]))
  return (
    <li className={`${SPECS_PANEL} min-w-0 p-3 sm:p-4`} data-question={q.key} data-question-kind={q.kind}>
      <fieldset disabled={busy} className="flex min-w-0 flex-col gap-3">
        <legend className="sr-only">{t('specs.questionSets.form.question', { n })}</legend>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-label-sm font-semibold" aria-hidden={q.openPoint === null ? true : undefined}>
            {t('specs.questionSets.form.question', { n })}
            {q.openPoint !== null && <span className="font-normal text-foreground/70">{t('specs.questionSets.form.about')} <ShellLink href={openPointPath(at.orgSlug, at.projectKey, q.openPoint)} className="font-mono underline underline-offset-2" data-question-point={q.openPoint}>{`OP-${q.openPoint}`}</ShellLink></span>}
          </span>
          <span className="flex gap-1">
            <button type="button" className={ICON} disabled={index === 0} aria-label={t('specs.questionSets.form.up', { n })} onClick={() => onMove(-1)} data-question-up=""><ArrowUp aria-hidden="true" className="size-4" /></button>
            <button type="button" className={ICON} disabled={n === of} aria-label={t('specs.questionSets.form.down', { n })} onClick={() => onMove(1)} data-question-down=""><ArrowDown aria-hidden="true" className="size-4" /></button>
            <button type="button" className={ICON} aria-label={t('specs.questionSets.form.remove', { n })} onClick={onRemove} data-question-remove=""><Trash2 aria-hidden="true" className="size-4" /></button>
          </span>
        </div>
        <Labelled id={`${id}-text`} label={t('specs.questionSets.form.text')} fault={say(faults.text)}>
          <textarea id={`${id}-text`} rows={2} dir="auto" value={q.text} onChange={(e) => onChange({ text: e.target.value })} className={`${FIELD} aria-[invalid]:border-destructive`} {...describedBy(`${id}-text`, { fault: say(faults.text) })} data-question-field="text" />
        </Labelled>
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-kind`} className="text-label-sm font-medium">{t('specs.questionSets.form.kind')}</label>
          <select id={`${id}-kind`} value={q.kind} onChange={(e) => onChange({ kind: e.target.value as QuestionKind })} className={`${SELECT} w-fit`} data-question-field="kind">
            {KINDS.map((k) => <option key={k} value={k}>{t(KIND_WORDS[k])}</option>)}
          </select>
        </div>
        {choose && (
          <Labelled id={`${id}-options`} label={t('specs.questionSets.form.options')} hint={t('specs.questionSets.form.optionsHint')} fault={say(faults.options)}>
            <textarea id={`${id}-options`} rows={3} dir="auto" value={q.options} onChange={(e) => onChange({ options: e.target.value })} className={`${FIELD} aria-[invalid]:border-destructive`} {...own('options')} data-question-field="options" />
          </Labelled>
        )}
        {q.kind === 'number' && (
          <Labelled id={`${id}-unit`} label={t('specs.questionSets.form.unit')} hint={t('specs.questionSets.form.unitHint')} fault={say(faults.unit)}>
            <input id={`${id}-unit`} type="text" dir="auto" autoComplete="off" value={q.unit} onChange={(e) => onChange({ unit: e.target.value })} className={`${FIELD} max-w-60 aria-[invalid]:border-destructive`} {...own('unit')} data-question-field="unit" />
          </Labelled>
        )}
        <details className="min-w-0" open={open} onToggle={(e) => setMore(e.currentTarget.open)} data-question-more="">
          <summary className="w-fit cursor-pointer rounded-sm text-label-sm text-foreground/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('specs.questionSets.form.more')}</summary>
          <div className="flex min-w-0 flex-col gap-3 pt-3">
            <Labelled id={`${id}-help`} label={t('specs.questionSets.form.help')} hint={t('specs.questionSets.form.helpHint')} fault={say(faults.help)}>
              <textarea id={`${id}-help`} rows={2} dir="auto" value={q.help} onChange={(e) => onChange({ help: e.target.value })} className={`${FIELD} aria-[invalid]:border-destructive`} {...own('help')} data-question-field="help" />
            </Labelled>
            <Labelled id={`${id}-becomes`} label={t('specs.questionSets.form.becomes')} hint={q.kind === 'number' && q.unit.trim() !== '' ? t('specs.questionSets.form.becomesHintUnit', { place: ANSWER_PLACE, unit: q.unit.trim() }) : t('specs.questionSets.form.becomesHint', { place: ANSWER_PLACE })} fault={say(faults.becomes)}>
              <textarea id={`${id}-becomes`} rows={2} dir="auto" value={q.becomes} onChange={(e) => onChange({ becomes: e.target.value })} className={`${FIELD} aria-[invalid]:border-destructive`} {...own('becomes')} data-question-field="becomes" />
            </Labelled>
            {documents.length > 0 && (
              <div className="flex min-w-0 flex-col gap-1">
                <label htmlFor={`${id}-document`} className="text-label-sm font-medium">{t('specs.questionSets.form.document')}</label>
                <select id={`${id}-document`} value={q.documentId} onChange={(e) => onChange({ documentId: e.target.value })} className={SELECT} data-question-field="document">
                  <option value="">{t('specs.questionSets.form.noDocument')}</option>
                  {Array.from(namesApart(byTitle(documents), (d) => d.title, (d) => d.specSlug ?? ''), ([key, title]) => <option key={key} value={key}>{title}</option>)}
                </select>
              </div>
            )}
          </div>
        </details>
      </fieldset>
    </li>
  )
}

export interface PeopleFieldsProps {
  people: readonly FormPerson[]
  members: PeopleLoad
  outside: QuestionSetList['outside']
  busy: boolean
  onChange(people: FormPerson[]): void
}

const OUTSIDE_WORDS: Readonly<Record<Exclude<QuestionSetList['outside'], 'yes'>, string>> = { not_you: 'specs.questionSets.people.notYou', off: 'specs.questionSets.people.off' }

/** Who is asked: members of the organisation by name, people outside it by their address. */
export function PeopleFields({ people, members, outside, busy, onChange }: PeopleFieldsProps) {
  const { t } = useTranslation()
  const id = useId()
  const title = useRef<HTMLHeadingElement>(null)
  const known = new Set(people.map(personKey))
  const nameOf = (p: FormPerson) => {
    if (p.kind === 'outside') return p.email
    const member = members.status === 'ready' ? members.value.people.find((m) => m.userId === p.userId) : undefined
    return p.name ?? member?.displayName ?? member?.email ?? t('specs.members.unnamed')
  }
  const full = people.length >= L.people
  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-3" data-set-people={people.length}>
      <h3 ref={title} id={`${id}-title`} tabIndex={-1} className="text-label-lg font-semibold outline-none" data-set-people-title="">{t('specs.questionSets.people.title')}</h3>
      <p className="text-label-sm text-foreground/70">{t('specs.questionSets.people.hint')}</p>
      {people.length > 0 && (
        <ul className={SPECS_LIST} aria-labelledby={`${id}-title`}>
          {people.map((p) => (
            <li key={personKey(p)} className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-2 text-label-sm" data-set-person={personKey(p)}>
              <span className="min-w-0 wrap-anywhere" dir="auto">{nameOf(p)}{p.kind === 'outside' && <span className="text-foreground/70"> · {t('specs.questionSets.people.outside')}</span>}</span>
              <SecondaryButton
                className="px-3"
                disabled={busy}
                aria-label={t('specs.questionSets.people.removeOf', { name: nameOf(p) })}
                onClick={() => {
                  onChange(people.filter((x) => personKey(x) !== personKey(p)))
                  title.current?.focus()
                }}
              >
                {t('specs.questionSets.people.remove')}
              </SecondaryButton>
            </li>
          ))}
        </ul>
      )}
      {full ? (
        <p className="text-label-sm text-foreground/70">{t('specs.questionSets.people.full', { max: L.people })}</p>
      ) : (
        <>
          <PersonToList
            people={members}
            exclude={known}
            busy={busy}
            label={t('specs.questionSets.people.member')}
            onAdd={(m) => onChange([...people, { kind: 'member', userId: m.userId, name: m.displayName }])}
          />
          {outside === 'yes' ? (
            <OutsideInput busy={busy} known={known} members={members} onAdd={(p) => onChange([...people, p])} />
          ) : (
            <p className="text-label-sm text-foreground/70" data-set-outside={outside}>{t(OUTSIDE_WORDS[outside])}</p>
          )}
        </>
      )}
    </section>
  )
}

/** The address of somebody outside; one that belongs to a member the reader can see is that member. */
export function OutsideInput({ busy, known, members, onAdd }: { busy: boolean; known: ReadonlySet<string>; members: PeopleLoad; onAdd(person: FormPerson): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [email, setEmail] = useState('')
  const [fault, setFault] = useState<string | null>(null)
  const add = () => {
    const typed = email.trim()
    if (!looksLikeEmail(typed)) return setFault(t('specs.questionSets.people.noEmail'))
    const member = members.status === 'ready' ? members.value.people.find((m) => m.email?.toLowerCase() === typed.toLowerCase()) : undefined
    const person: FormPerson = member ? { kind: 'member', userId: member.userId, name: member.displayName } : { kind: 'outside', email: typed }
    if (known.has(personKey(person))) return setFault(t('specs.questionSets.people.twice'))
    setFault(null)
    setEmail('')
    onAdd(person)
  }
  return (
    <Labelled id={`${id}-email`} label={t('specs.questionSets.people.email')} hint={t('specs.questionSets.people.emailHint')} fault={fault}>
      <div className="flex min-w-0 flex-wrap gap-2">
        <input
          id={`${id}-email`}
          type="email"
          inputMode="email"
          autoComplete="off"
          value={email}
          disabled={busy}
          onChange={(e) => {
            setEmail(e.target.value)
            setFault(null)
          }}
          enterKeyHint="done"
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            e.preventDefault()
            add()
          }}
          className={`${FIELD} min-w-0 flex-1 basis-40 aria-[invalid]:border-destructive`}
          {...hinted(`${id}-email`, fault)}
          data-set-email=""
        />
        <SecondaryButton onClick={add} disabled={busy || email.trim() === ''} data-set-email-add="">{t('specs.questionSets.people.add')}</SecondaryButton>
      </div>
    </Labelled>
  )
}
