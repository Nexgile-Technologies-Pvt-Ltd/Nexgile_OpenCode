/**
 * "Only these topics" and "Without sense" (GRD-5, docs/agents/only-these-topics.md): the cards on the page of the organisation, and in the step "Rules" of a
 * project. Who uses them says where a change goes.
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pencil, Plus, X } from 'lucide-react'
import { FIT_AWAY, FIT_LIMITS as L, FIT_RULES, type FitAway, type FitRule, type FitWords, onlyTopicsOf, senseRuleOf, SEVERAL_TOPICS, type SeveralTopics, SURENESS, type Sureness, type WrittenOnlyTopics } from '@nexgile/agent-spec/content-rules'
import { written } from '@nexgile/agent-spec/signs'
import { formatLanguageName, formatNumber } from '../../format'
import { SecondaryButton, TextField } from '../../pages/page-parts'
import { Segments, Switch } from '../judges/parts'
import { FIELD, LABEL } from '../release/parts'
import { useUnsentFields } from '../unsent'
import { type AllowedTopicText, ANY, type FitChange, type FitRules, fieldsOf, leastsWith, saysOf, saysProblem, senseExamples, textsOf, topicOf, topicProblems, withOnlyTopics, withSense, withTopic, type WrittenSense } from './fit-rules'
import { Card, ChangeDialog, Choice, Fact, SMALL_BUTTON } from './parts'
import { Mark } from './TriedText'
import { chanceWord, fitWord } from './words'

export interface FitEdit {
  /** The name of the place for words that nobody has sent yet (`unsent.ts`). */
  place: string
  /** The change stays on this page until somebody saves it, so each letter may go into it. */
  isLocal: boolean
  choose(change: FitChange): void
  /** Of a dialog: rejects when it was not taken. */
  save(change: FitChange): Promise<void>
}
export interface FitCardProps {
  rules: FitRules
  /** Null: the person only reads. */
  edit: FitEdit | null
}

const ICON_BUTTON = 'grid size-8 shrink-0 place-items-center !p-0 max-md:size-11'

function OnOff({ name, title, isOn, edit, onTurn }: { name: string; title: string; isOn: boolean; edit: FitEdit | null; onTurn(on: boolean): void }) {
  const { t } = useTranslation()
  return edit
    ? <Switch name={name} isOn={isOn} label={title} onChange={onTurn} />
    : <span data-rules-on={isOn}><Mark tone={isOn ? 'good' : 'quiet'}>{t(isOn ? 'studio.contentRules.fit.on' : 'studio.contentRules.fit.off')}</Mark></span>
}

// ── only these topics ────────────────────────────────────────────────────────

export function OnlyTopicsCard({ rules, edit }: FitCardProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState<AllowedTopicText | 'new' | null>(null)
  /** What was there when somebody turned it off: a second press brings it back. */
  const [last, setLast] = useState<WrittenOnlyTopics | null>(null)
  const { onlyTopics } = rules
  const list = onlyTopics && onlyTopicsOf(onlyTopics)
  const topics = onlyTopics?.topics ?? []
  const turn = (on: boolean) => {
    if (!on) {
      setLast(onlyTopics)
      edit?.choose(withOnlyTopics(null))
    } else if (last) edit?.choose(withOnlyTopics(last))
    // a rule needs one topic at least
    else setOpen('new')
  }
  return (
    <Card title={t('studio.contentRules.onlyTopics.title')} name="only-topics" aside={<OnOff name="only-topics" title={t('studio.contentRules.onlyTopics.title')} isOn={list !== null} edit={edit} onTurn={turn} />}>
      <p className="text-label-sm text-secondary">{t(list ? 'studio.contentRules.onlyTopics.about' : 'studio.contentRules.onlyTopics.none')}</p>
      {list && (
        <>
          <table className="w-full table-fixed border-collapse text-start text-label-sm" data-rules-topics={topics.length}>
            <thead>
              <tr className="text-secondary">
                <th scope="col" className="w-[24%] py-2 pe-3 max-sm:w-[34%] text-start font-normal">{t('studio.contentRules.onlyTopics.column.topic')}</th>
                <th scope="col" className="py-2 pe-3 text-start font-normal">{t('studio.contentRules.onlyTopics.column.sentence')}</th>
                <th scope="col" className="py-2 pe-3 text-start font-normal max-sm:hidden">{t('studio.contentRules.onlyTopics.column.examples')}</th>
                {edit && <th scope="col" className="w-[4.75rem] max-md:w-24 max-sm:w-11"><span className="sr-only">{t('studio.contentRules.change')}</span></th>}
              </tr>
            </thead>
            <tbody>
              {topics.map((topic) => (
                <tr key={topic.name} className="border-t border-border align-top" data-rules-topic={topic.name}>
                  <th scope="row" dir="auto" className="py-2.5 pe-3 text-start font-semibold wrap-anywhere">{written(topic.name)}</th>
                  <td dir="auto" className="py-2.5 pe-3 wrap-anywhere">{written(topic.about)}<Examples topic={topic} className="mt-1 text-secondary sm:hidden" /></td>
                  <td dir="auto" className="py-2.5 pe-3 wrap-anywhere max-sm:hidden"><Examples topic={topic} /></td>
                  {edit && (
                    <td className="py-1.5">
                      <div className="flex justify-end gap-1 max-sm:flex-col">
                        <SecondaryButton onClick={() => setOpen(topic)} className={ICON_BUTTON} aria-label={t('studio.contentRules.checks.changeOf', { name: written(topic.name) })} data-rules-change={topic.name}><Pencil aria-hidden="true" className="size-4" /></SecondaryButton>
                        <SecondaryButton onClick={() => { if (topics.length === 1) setLast(onlyTopics); edit.choose(withTopic(topic.name, null)) }} className={ICON_BUTTON} aria-label={t('studio.contentRules.removeOf', { name: written(topic.name) })} data-rules-remove={topic.name}><X aria-hidden="true" className="size-4" /></SecondaryButton>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
            {edit && <SecondaryButton onClick={() => setOpen('new')} disabled={topics.length >= L.topics} className={`${SMALL_BUTTON} inline-flex items-center gap-1.5`} data-rules-add="allowed-topic"><Plus aria-hidden="true" className="size-4 shrink-0" />{t('studio.contentRules.onlyTopics.add')}</SecondaryButton>}
            <span className="text-label-sm text-secondary tabular-nums" data-rules-topic-count={topics.length}>{t('studio.contentRules.onlyTopics.count', { number: formatNumber(topics.length), max: formatNumber(L.topics) })}</span>
          </div>
          <Choices list={list} edit={edit} />
          <Says of={onlyTopics?.says} label={t('studio.contentRules.fit.says.label')} hint={t('studio.contentRules.onlyTopics.says.hint')} name="only-topics" edit={edit} isRead={list.then !== 'note' && list.then !== 'refuse'} onChange={(says) => edit?.choose(withOnlyTopics({ says }))} />
        </>
      )}
      {edit && open && <TopicDialog topic={open === 'new' ? null : open} others={topics.map(({ name }) => name)} edit={edit} onClose={() => setOpen(null)} />}
    </Card>
  )
}

const SHOWN = 2
function Examples({ topic: { examples = [] }, className = '' }: { topic: AllowedTopicText; className?: string }) {
  const { t } = useTranslation()
  if (examples.length === 0) return null
  return (
    <span className={`flex flex-col gap-0.5 ${className}`}>
      {examples.slice(0, SHOWN).map((one) => <span key={one}>{t('studio.contentRules.try.found.quote', { words: written(one) })}</span>)}
      {examples.length > SHOWN && <span className="text-secondary">{t('studio.contentRules.onlyTopics.moreExamples', { count: examples.length - SHOWN, number: formatNumber(examples.length - SHOWN) })}</span>}
    </span>
  )
}

function Choices({ list, edit }: { list: ReturnType<typeof onlyTopicsOf>; edit: FitEdit | null }) {
  const { t } = useTranslation()
  const words = { sure: t('studio.contentRules.onlyTopics.sure'), several: t('studio.contentRules.onlyTopics.several'), then: t('studio.contentRules.fit.what'), away: t('studio.contentRules.onlyTopics.away') }
  if (!edit) {
    return (
      <>
        <Fact name="topics-sure" label={words.sure}>{fitWord(t, 'sure', list.sure)}</Fact>
        <Fact name="topics-several" label={words.several}>{fitWord(t, 'several', list.several)}</Fact>
        <Fact name="topics-then" label={words.then}>{fitWord(t, 'then', list.then)}</Fact>
        <Fact name="topics-away" label={words.away}>{fitWord(t, 'away', list.away)}</Fact>
      </>
    )
  }
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-end gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <p aria-hidden="true" className={LABEL}>{words.sure}</p>
          <Segments<Sureness> name="topics-sure" label={words.sure} value={list.sure} options={[...SURENESS].reverse().map((one) => [one, fitWord(t, 'sure', one)] as const)} onChange={(sure) => edit.choose(withOnlyTopics({ sure }))} />
        </div>
        <Choice<SeveralTopics> name="topics-several" label={words.several} value={list.several} options={SEVERAL_TOPICS.map((one) => [one, fitWord(t, 'several', one)] as const)} onChange={(several) => edit.choose(withOnlyTopics({ several }))} className="flex-1 basis-48" />
      </div>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <Choice<FitRule> name="topics-then" label={words.then} value={list.then} options={FIT_RULES.map((one) => [one, fitWord(t, 'then', one)] as const)} onChange={(then) => edit.choose(withOnlyTopics({ then }))} />
        <Choice<FitAway> name="topics-away" label={words.away} value={list.away} options={FIT_AWAY.map((one) => [one, fitWord(t, 'away', one)] as const)} onChange={(away) => edit.choose(withOnlyTopics({ away }))} />
      </div>
    </>
  )
}

function TopicDialog({ topic, others, edit, onClose }: { topic: AllowedTopicText | null; others: readonly string[]; edit: FitEdit; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { fields, type, forget } = useUnsentFields(`${edit.place}.topic.${topic?.name ?? ''}`, { ...fieldsOf(topic) })
  const [isTouched, setTouched] = useState(false)
  const problems = topicProblems(t, fields, others.filter((name) => name !== topic?.name))
  const wrong = isTouched ? problems : {}
  const area = (name: 'about' | 'examples', rows: number, label: string, hint: string) => (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={`${id}-${name}`} className={LABEL}>{label}</label>
      <p id={`${id}-${name}-hint`} className="text-label-sm text-secondary">{hint}</p>
      <textarea
        id={`${id}-${name}`} rows={rows} dir="auto" value={fields[name]} aria-invalid={wrong[name] ? true : undefined} aria-describedby={`${id}-${name}-hint${wrong[name] ? ` ${id}-${name}-problem` : ''}`}
        onChange={(event) => type(name, event.target.value)} className={`${FIELD} w-full py-1.5 text-label-sm`} data-rules-topic-field={name}
      />
      {wrong[name] && <p id={`${id}-${name}-problem`} role="alert" className="text-label-sm text-destructive" data-rules-problem="">{wrong[name]}</p>}
    </div>
  )
  return (
    <ChangeDialog<FitChange>
      name="allowed-topic" title={t(topic ? 'studio.contentRules.onlyTopics.changeTopic' : 'studio.contentRules.onlyTopics.addTopic')} about={<p>{t('studio.contentRules.onlyTopics.how')}</p>} save={edit.save} forget={forget} onClose={onClose}
      {...(edit.isLocal && { press: t('studio.contentRules.onlyTopics.take') })}
      change={() => {
        setTouched(true)
        return Object.keys(problems).length > 0 ? null : withTopic(topic?.name ?? null, topicOf(fields))
      }}
    >
      <TextField id={`${id}-name`} dir="auto" label={t('studio.contentRules.name.label')} value={fields.name} autoComplete="off" autoFocus={!topic} error={wrong.name ?? null} className="w-full" onChange={(event) => type('name', event.target.value)} data-rules-topic-field="name" />
      {area('about', 3, t('studio.contentRules.onlyTopics.column.sentence'), t('studio.contentRules.onlyTopics.sentence.hint'))}
      {area('examples', 4, t('studio.contentRules.onlyTopics.column.examples'), t('studio.contentRules.onlyTopics.examples.hint', { max: formatNumber(L.examples) }))}
    </ChangeDialog>
  )
}

// ── without sense ────────────────────────────────────────────────────────────

export function SenseCard({ rules, edit }: FitCardProps) {
  const { t } = useTranslation()
  const id = useId()
  const [last, setLast] = useState<WrittenSense | null>(null)
  const { sense } = rules
  const rule = sense && senseRuleOf(sense)
  const title = t('studio.contentRules.sense.title')
  const leasts = rule ? leastsWith(rule.least) : []
  const at = rule ? leasts.findIndex((one) => Number(one) === Number(rule.least)) : 0
  const turn = (on: boolean) => {
    if (!on) setLast(sense)
    edit?.choose(withSense(on ? last ?? {} : null))
  }
  return (
    <Card title={title} name="sense" aside={<OnOff name="sense" title={title} isOn={rule !== null} edit={edit} onTurn={turn} />}>
      <p className="text-label-sm text-secondary">{t(rule ? 'studio.contentRules.sense.about' : 'studio.contentRules.sense.none')}</p>
      {rule && (
        <>
          {edit ? (
            <div className="flex min-w-0 items-center gap-2 text-label-sm text-secondary">
              <span id={`${id}-careful`}>{t('studio.contentRules.sense.careful')}</span>
              <input
                type="range" min={0} max={leasts.length - 1} step={1} value={at} aria-label={t('studio.contentRules.sense.least')} aria-valuetext={chanceWord(t, rule.least)}
                onChange={(event) => edit.choose(withSense({ least: leasts[Number(event.target.value)]! }))} className="h-9 min-w-0 flex-1 accent-[var(--accent-solid)] outline-none focus-visible:ring-2 focus-visible:ring-accent max-md:h-11" data-rules-sense-least={rule.least}
              />
              <span>{t('studio.contentRules.sense.strict')}</span>
            </div>
          ) : <Fact name="sense-least" label={t('studio.contentRules.sense.least')}>{chanceWord(t, rule.least)}</Fact>}
          <ul role="list" aria-label={t('studio.contentRules.sense.examples')} className="flex min-w-0 flex-col divide-y divide-border">
            {senseExamples(rule.least).map(({ text, sure, why, isStopped }) => {
              const words = t(`studio.contentRules.fit.why.${why}`)
              return (
                <li key={text} className="grid min-w-0 grid-cols-2 items-center gap-3 py-2 text-label-sm" data-rules-sense-example={isStopped ? 'stopped' : 'fine'}>
                  <span dir="ltr" className="min-w-0 wrap-anywhere">{t('studio.contentRules.try.found.quote', { words: text })}</span>
                  <span className="min-w-0"><Mark tone={isStopped ? (rule.then === 'note' ? 'attention' : 'stop') : 'good'}>{isStopped ? t(rule.then === 'note' ? 'studio.contentRules.fit.chip.noted' : 'studio.contentRules.fit.chip.stopped', { sure: formatNumber(sure), why: words }) : sure > 0 ? t('studio.contentRules.fit.chip.goesOn', { sure: formatNumber(sure) }) : t('studio.contentRules.fit.chip.fine', { why: words })}</Mark></span>
                </li>
              )
            })}
          </ul>
          {edit
            ? <Choice<FitRule> name="sense-then" label={t('studio.contentRules.fit.what')} value={rule.then} options={FIT_RULES.map((one) => [one, fitWord(t, 'then', one)] as const)} onChange={(then) => edit.choose(withSense({ then }))} />
            : <Fact name="sense-then" label={t('studio.contentRules.fit.what')}>{fitWord(t, 'then', rule.then)}</Fact>}
          <Says of={sense?.says} label={t('studio.contentRules.fit.says.label')} hint={t('studio.contentRules.sense.says.hint')} name="sense" edit={edit} isRead={rule.then !== 'note' && rule.then !== 'refuse'} onChange={(says) => edit?.choose(withSense({ says }))} />
        </>
      )}
    </Card>
  )
}

// ── what a person reads ──────────────────────────────────────────────────────

const LANGUAGES = ['en', 'de', 'fr', 'es', 'it', 'nl', 'pl', 'pt', 'tr', 'uk', 'ar'] as const

/** One text for everybody, or one for each language. `isRead`: with what follows now, somebody reads it. */
function Says({ of, label, hint, name, edit, isRead, onChange }: { of: string | FitWords | undefined; label: string; hint: string; name: string; edit: FitEdit | null; isRead: boolean; onChange(says: string | FitWords | undefined): void }) {
  const { t } = useTranslation()
  const id = useId()
  const kept = textsOf(of)
  /** What somebody types, until the field is left. */
  const [typed, setTyped] = useState<Readonly<Record<string, string>>>({})
  const [added, setAdded] = useState<readonly string[]>([])
  const fields = useRef(new Map<string, HTMLTextAreaElement>())
  const languageName = (language: string) => (language === ANY ? t('studio.contentRules.harm.says.any') : formatLanguageName(language))
  if (!isRead) return null
  if (!edit) {
    const texts = Object.entries(kept)
    return <Fact name={`${name}-says`} label={label}>{texts.length === 0 ? hint : texts.map(([language, text]) => <span key={language} dir="auto" lang={language === ANY ? undefined : language} className="block whitespace-pre-line wrap-anywhere">{texts.length > 1 && `${languageName(language)}: `}{written(text)}</span>)}</Fact>
  }
  const languages = [...new Set([ANY, ...Object.keys(kept), ...added])]
  const keep = (language: string, text: string) => {
    if (saysProblem(t, text) === null && text.trim() !== (kept[language] ?? '')) onChange(saysOf({ ...kept, [language]: text }))
  }
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className={`${LABEL} mb-1.5`}>{label}</legend>
      {languages.map((language) => {
        const text = typed[language] ?? kept[language] ?? ''
        const problem = saysProblem(t, text)
        const field = `${id}-${language}`
        return (
          <div key={language} className="flex min-w-0 flex-col gap-1">
            <label htmlFor={field} className={languages.length === 1 ? 'sr-only' : 'text-label-sm'}>{languages.length === 1 ? label : languageName(language)}</label>
            <textarea
              ref={(element) => { if (element) fields.current.set(language, element); else fields.current.delete(language) }}
              id={field} rows={2} dir="auto" lang={language === ANY ? undefined : language} value={text} placeholder={language === ANY ? hint : undefined} aria-invalid={problem ? true : undefined} aria-describedby={problem ? `${field}-problem` : undefined}
              onChange={(event) => { setTyped({ ...typed, [language]: event.target.value }); if (edit.isLocal) keep(language, event.target.value) }}
              onBlur={(event) => {
                keep(language, event.target.value)
                if (problem === null) setTyped(({ [language]: _, ...others }) => others)
              }}
              className={`${FIELD} w-full py-1.5 text-label-sm`} data-rules-fit-text={`${name} ${language}`}
            />
            {problem && <p id={`${field}-problem`} role="alert" className="text-label-sm text-destructive" data-rules-problem="">{problem}</p>}
          </div>
        )
      })}
      <Choice<string> name={`${name}-language`} label={t('studio.contentRules.fit.says.add')} value="" options={[['', t('studio.contentRules.fit.says.choose')], ...LANGUAGES.filter((one) => !languages.includes(one)).map((one) => [one, languageName(one)] as const)]} onChange={(language) => { setAdded([...added, language]); setTimeout(() => fields.current.get(language)?.focus()) }} className="max-w-60" />
    </fieldset>
  )
}
