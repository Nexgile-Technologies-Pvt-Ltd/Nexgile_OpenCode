/** What the company itself writes (SAF-1): subjects, its own words and patterns, and the names that stay readable. */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Lock, Plus, X } from 'lucide-react'
import { CONTENT_PLACES, type ContentPlace, type ContentRule, LONGEST_OWN, LONGEST_READABLE, READABLE_MOST, STRICTER_RULES, TOPIC_RULES, type TopicRule, USUAL_TOPIC_PLACES } from '@nexgile/agent-spec/content'
import { OWN_MOST, SEVERITIES, type Severity, TOPICS_MOST, whyNoPattern } from '@nexgile/agent-spec/content-rules'
import { written } from '@nexgile/agent-spec/signs'
import { formatNumber } from '../../format'
import { SecondaryButton, TextField } from '../../pages/page-parts'
import { FIELD, LABEL } from '../release/parts'
import { useUnsentFields } from '../unsent'
import { Card, type CardProps, ChangeDialog, Choice, placeOf, Places, SMALL_BUTTON } from './parts'
import { differenceOf, linesOf, type OwnRule, type Rules, type Topic, withContent, withEntry, withWords } from './rules'
import { SeverityMark } from './SeverityMark'
import { severityWord } from './severity-words'
import { placesWord, ruleWord } from './words'

type Edit = NonNullable<CardProps['edit']>
const NAME_MOST = 80
const [ABOUT_LEAST, ABOUT_MOST] = [10, 1_000]
const [WORD_LEAST, WORD_MOST, WORDS_MOST] = [2, 200, 500]

/** What is wrong with the name of an entry. Null: nothing. */
export function useNameProblem(): (name: string, others: readonly string[]) => string | null {
  const { t } = useTranslation()
  return (name, others) => (name === '' ? t('studio.contentRules.name.missing') : /[\p{C}"[\]<>]/u.test(name) ? t('studio.contentRules.name.wrong') : others.includes(name) ? t('studio.contentRules.name.twice') : null)
}

function Entry({ name, children, mark, edit, onOpen, onRemove }: { name: string; children: ReactNode; mark?: ReactNode; edit: Edit | null; onOpen(): void; onRemove(): void }) {
  const { t } = useTranslation()
  return (
    <li className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-2 py-2.5" data-rules-entry={name}>
      <div className="min-w-0 flex-1 basis-56">
        <p className="flex min-w-0 flex-wrap items-center gap-x-2 text-label-sm font-medium"><span dir="auto" className="min-w-0 wrap-anywhere">{written(name)}</span>{mark}</p>
        {children}
      </div>
      {edit && (
        <div className="flex shrink-0 gap-2">
          <SecondaryButton onClick={onOpen} className={SMALL_BUTTON} aria-label={t('studio.contentRules.checks.changeOf', { name: written(name) })} data-rules-change={name}>{t('studio.contentRules.change')}</SecondaryButton>
          <SecondaryButton onClick={onRemove} className="grid size-8 shrink-0 place-items-center !p-0 max-md:size-11" aria-label={t('studio.contentRules.removeOf', { name: written(name) })} data-rules-remove={name}><X aria-hidden="true" className="size-4" /></SecondaryButton>
        </div>
      )}
    </li>
  )
}

const AddButton = ({ name, onAdd, children }: { name: string; onAdd(): void; children: string }) => (
  <SecondaryButton onClick={onAdd} className={`${SMALL_BUTTON} inline-flex items-center gap-1.5 self-start`} data-rules-add={name}><Plus aria-hidden="true" className="size-4 shrink-0" />{children}</SecondaryButton>
)

// ── subjects ─────────────────────────────────────────────────────────────────

export function Topics({ rules, edit }: CardProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState<Topic | 'new' | null>(null)
  const topics = rules.content?.topics ?? []
  return (
    <Card title={t('studio.contentRules.topics.title')} name="topics">
      <p className="text-label-sm text-secondary">{t('studio.contentRules.topics.about')}</p>
      {topics.length === 0 && <p className="text-label-sm" data-rules-none="topics">{t('studio.contentRules.topics.none')}</p>}
      {topics.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col divide-y divide-border">
          {topics.map((topic) => (
            <Entry key={topic.name} name={topic.name} mark={topic.severity && <SeverityMark severity={topic.severity} />} edit={edit} onOpen={() => setOpen(topic)} onRemove={() => edit?.choose(withEntry('topics', topic, null))}>
              <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{written(topic.about)}</p>
              <p className="text-label-sm text-secondary">{t(`studio.contentRules.topics.then.${topic.then ?? 'refuse'}`)} · {placesWord(t, topic.places ?? USUAL_TOPIC_PLACES)}</p>
            </Entry>
          ))}
        </ul>
      )}
      {edit && topics.length < TOPICS_MOST && <AddButton name="topic" onAdd={() => setOpen('new')}>{t('studio.contentRules.topics.add')}</AddButton>}
      {edit && open && <TopicDialog topic={open === 'new' ? null : open} rules={rules} edit={edit} onClose={() => setOpen(null)} />}
    </Card>
  )
}

/** Whoever says how bad a rule is can leave what follows to the table of severities (GRD-4). */
const bySeverityOf = (severity: Severity | null) => (severity === null ? [] : (['by_severity'] as const))

/** How bad a find of the rule is. Nobody has to say it: then the rule alone says what follows. */
function SeverityChoice({ name, severity, onChange }: { name: string; severity: Severity | null; onChange(severity: Severity | null): void }) {
  const { t } = useTranslation()
  return (
    <Choice<Severity | 'none'>
      name={name} label={t('studio.contentRules.judged.column.severity')} value={severity ?? 'none'} options={[['none', t('studio.contentRules.severity.notSaid')], ...SEVERITIES.map((one) => [one, severityWord(t, one)] as const)]}
      onChange={(next) => onChange(next === 'none' ? null : next)}
    />
  )
}

function TopicDialog({ topic, rules, edit, onClose }: { topic: Topic | null; rules: Rules; edit: Edit; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { first, fields, type, forget } = useUnsentFields(placeOf(edit, 'topic', topic?.name), { name: topic?.name ?? '', about: topic?.about ?? '' })
  const { name, about } = fields
  const [places, setPlaces] = useState<ContentPlace[]>([...(topic?.places ?? USUAL_TOPIC_PLACES)])
  const [then, setThen] = useState<NonNullable<Topic['then']>>(topic?.then ?? 'refuse')
  const [severity, setSeverity] = useState<Severity | null>(topic?.severity ?? null)
  const [isTouched, setTouched] = useState(false)
  // without a place it would be only what goes out, also when somebody chose all of them
  const topicOf = (words: typeof fields): Topic => ({ name: words.name.trim(), about: words.about.trim(), then, places, ...(severity && { severity }) })
  const is = topicOf(fields)
  /** As it was when the dialog opened. */
  const [was] = useState(() => topicOf(first))
  const nameProblem = useNameProblem()(name.trim(), (rules.content?.topics ?? []).map((one) => one.name).filter((one) => one !== topic?.name))
  const aboutProblem = about.trim().length < ABOUT_LEAST ? t('studio.contentRules.topics.aboutMissing') : null
  const placesProblem = places.length === 0 ? t('studio.contentRules.checks.nowhere') : null
  return (
    <ChangeDialog
      name="topic" title={t(topic ? 'studio.contentRules.topics.change' : 'studio.contentRules.topics.add')} about={<p>{t('studio.contentRules.topics.how')}</p>} save={edit.save} forget={forget} onClose={onClose}
      change={() => {
        setTouched(true)
        return nameProblem ?? aboutProblem ?? placesProblem ? null : withEntry('topics', topic && was, is)
      }}
    >
      <TextField id={`${id}-name`} dir="auto" label={t('studio.contentRules.name.label')} value={name} maxLength={NAME_MOST} autoComplete="off" autoFocus={!topic} error={isTouched ? nameProblem : null} className="w-full" onChange={(event) => type('name', event.target.value)} data-rules-name="" />
      <Lines id={`${id}-about`} name="about" label={t('studio.contentRules.topics.aboutLabel')} hint={t('studio.contentRules.topics.aboutHint')} value={about} rows={3} maxLength={ABOUT_MOST} problem={isTouched ? aboutProblem : null} onChange={(text) => type('about', text)} />
      <SeverityChoice name="topic-severity" severity={severity} onChange={(next) => { setSeverity(next); if (next === null && then === 'by_severity') setThen('refuse') }} />
      <Choice<NonNullable<Topic['then']>> name="topic-then" label={t('studio.contentRules.then')} value={then} options={[...TOPIC_RULES, ...bySeverityOf(severity)].map((rule) => [rule, t(`studio.contentRules.topics.then.${rule}`)] as const)} onChange={setThen} />
      <Places label={t('studio.contentRules.where')} places={places} problem={isTouched ? placesProblem : null} onChange={setPlaces} />
    </ChangeDialog>
  )
}

/** A field with several lines. */
export function Lines({ id, name, label, hint, value, rows, maxLength, problem, isSecret, onChange }: { id: string; name: string; label: string; hint: string; value: string; rows: number; maxLength?: number; problem: string | null; isSecret?: boolean; onChange(text: string): void }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className={LABEL}>{label}</label>
      <p id={`${id}-hint`} className="text-label-sm text-secondary">{hint}</p>
      <textarea
        id={id} rows={rows} dir="auto" value={value} maxLength={maxLength} aria-invalid={problem ? true : undefined} aria-describedby={`${id}-hint${problem ? ` ${id}-problem` : ''}`} spellCheck={false}
        onChange={(event) => onChange(event.target.value)} className={`${FIELD} w-full py-1.5 text-label-sm`} data-rules-lines={name} data-is-secret={isSecret ? '' : undefined}
      />
      {problem && <p id={`${id}-problem`} role="alert" className="text-label-sm text-destructive wrap-anywhere" data-rules-problem="">{problem}</p>}
    </div>
  )
}

/** What is wrong with a list of single words, one in each line. Null: nothing. */
function useWordsProblem(): (words: readonly string[], limits: { least: number; longest: number; most: number }) => string | null {
  const { t } = useTranslation()
  return (words, { least, longest, most }) => {
    const [short, long] = [words.find((word) => word.length < least), words.find((word) => word.length > longest)]
    if (short !== undefined) return t('studio.contentRules.words.short', { word: short, least: formatNumber(least) })
    if (long !== undefined) return t('studio.contentRules.words.long', { word: `${long.slice(0, 40)}…`, most: formatNumber(longest) })
    return words.length > most ? t('studio.contentRules.words.tooMany', { most: formatNumber(most), number: formatNumber(words.length) }) : null
  }
}

// ── words and patterns ───────────────────────────────────────────────────────

const SHOWN = 5
const UNFOLD = 'min-h-9 self-start rounded-md text-label-sm font-medium text-accent outline-none focus-visible:ring-2 focus-visible:ring-accent'
/** Whoever approves a version has to be able to read each word of it. */
function LooksFor({ rule: { name, words = [], pattern, hidden } }: { rule: OwnRule }) {
  const { t } = useTranslation()
  const [showsAll, setShowsAll] = useState(false)
  const parts = hidden
    ? [...(hidden.words > 0 ? [t('studio.contentRules.own.hiddenWords', { count: hidden.words, number: formatNumber(hidden.words) })] : []), ...(hidden.pattern ? [t('studio.contentRules.own.hiddenPattern')] : [])].join(' ')
    : [...(words.length > 0 ? [(showsAll ? words : words.slice(0, SHOWN)).map((word) => written(word)).join(', ')] : []), ...(pattern === undefined ? [] : [t('studio.contentRules.own.pattern', { pattern: written(pattern) })])].join(' · ')
  return (
    <>
      <p dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-rules-looks-for="">{parts}</p>
      {words.length > SHOWN && (
        <button type="button" aria-expanded={showsAll} aria-label={showsAll ? t('studio.contentRules.own.fewerOf', { name: written(name) }) : t('studio.contentRules.own.allOf', { name: written(name), number: formatNumber(words.length) })} onClick={() => setShowsAll(!showsAll)} className={UNFOLD} data-rules-all-words="">
          {showsAll ? t('studio.contentRules.readable.fewer') : t('studio.contentRules.readable.all', { number: formatNumber(words.length) })}
        </button>
      )}
    </>
  )
}

export function OwnRules({ rules, edit }: CardProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState<OwnRule | 'new' | null>(null)
  const own = rules.content?.own ?? []
  const happens = ({ then = 'hide', places }: OwnRule): string =>
    [...Map.groupBy(CONTENT_PLACES, (place) => places?.[place] ?? then)].filter(([rule]) => rule !== 'let_through').map(([rule, at]) => `${ruleWord(t, rule)}: ${placesWord(t, at)}`).join(' · ')
  return (
    <Card title={t('studio.contentRules.own.title')} name="own">
      <p className="text-label-sm text-secondary">{t('studio.contentRules.own.about')}</p>
      {own.length === 0 && <p className="text-label-sm" data-rules-none="own">{t('studio.contentRules.own.none')}</p>}
      {own.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col divide-y divide-border">
          {own.map((rule) => (
            <Entry
              key={rule.name} name={rule.name} edit={edit} onOpen={() => setOpen(rule)} onRemove={() => edit?.choose(withEntry('own', rule, null))}
              mark={(
                <>
                  {rule.severity && <SeverityMark severity={rule.severity} />}
                  {rule.secret && <span className="inline-flex items-center gap-1 rounded-full bg-fill-selected px-2 py-0.5 font-normal" data-rules-secret=""><Lock aria-hidden="true" className="size-3 shrink-0" />{t('studio.contentRules.own.secret')}</span>}
                </>
              )}
            >
              <LooksFor rule={rule} />
              <p className="text-label-sm text-secondary">{happens(rule)}</p>
            </Entry>
          ))}
        </ul>
      )}
      {edit && own.length < OWN_MOST && <AddButton name="own" onAdd={() => setOpen('new')}>{t('studio.contentRules.own.add')}</AddButton>}
      {edit && open && <OwnDialog rule={open === 'new' ? null : open} rules={rules} edit={edit} onClose={() => setOpen(null)} />}
    </Card>
  )
}

/** A place has a rule of its own, or it goes by the severity as the whole rule does: then nothing is written for it. */
const atPlace = (all: NonNullable<OwnRule['places']>, place: ContentPlace, then: NonNullable<OwnRule['then']>): NonNullable<OwnRule['places']> =>
  then === 'by_severity' ? Object.fromEntries(Object.entries(all).filter(([one]) => one !== place)) : { ...all, [place]: then }

function OwnDialog({ rule, rules, edit, onClose }: { rule: OwnRule | null; rules: Rules; edit: Edit; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [then, setThen] = useState<NonNullable<OwnRule['then']>>(rule?.then ?? 'hide')
  const [severity, setSeverity] = useState<Severity | null>(rule?.severity ?? null)
  const [byPlace, setByPlace] = useState(rule?.places ?? null)
  const [isSecret, setSecret] = useState(rule?.secret ?? false)
  const [isTouched, setTouched] = useState(false)
  // words that not everybody may read do not stay in the browser either
  const { first, fields, type, forget } = useUnsentFields(placeOf(edit, 'own', rule?.name), { name: rule?.name ?? '', text: rule?.words?.join('\n') ?? '', pattern: rule?.pattern ?? '' }, !isSecret)
  const { name, text, pattern } = fields
  const words = linesOf(text)
  const ruleOf = (typed: typeof fields): OwnRule => {
    const lines = linesOf(typed.text)
    return { name: typed.name.trim(), ...(lines.length > 0 && { words: lines }), ...(typed.pattern !== '' && { pattern: typed.pattern }), then, ...(byPlace && { places: byPlace }), ...(isSecret && { secret: true }), ...(severity && { severity }) }
  }
  const is = ruleOf(fields)
  /** As it was when the dialog opened. */
  const [was] = useState(() => ruleOf(first))
  const nameProblem = useNameProblem()(name.trim(), (rules.content?.own ?? []).map((one) => one.name).filter((one) => one !== rule?.name))
  const listProblem = useWordsProblem()(words, { least: WORD_LEAST, longest: WORD_MOST, most: WORDS_MOST })
  const wordsProblem = words.length === 0 && pattern === '' ? t('studio.contentRules.own.nothing') : listProblem
  // the page asks only at the press: a pattern is wrong while somebody still types it
  const why = isTouched && pattern !== '' ? whyNoPattern(pattern) : null
  return (
    <ChangeDialog
      name="own" title={t(rule ? 'studio.contentRules.own.change' : 'studio.contentRules.own.add')} about={<p>{t('studio.contentRules.own.about')}</p>} save={edit.save} forget={forget} onClose={onClose}
      change={() => {
        setTouched(true)
        if (nameProblem ?? wordsProblem ?? (pattern === '' ? null : whyNoPattern(pattern))) return null
        return withEntry('own', rule && was, is)
      }}
    >
      <TextField id={`${id}-name`} dir="auto" label={t('studio.contentRules.name.label')} hint={t('studio.contentRules.own.nameHint')} value={name} maxLength={NAME_MOST} autoComplete="off" autoFocus={!rule} error={isTouched ? nameProblem : null} className="w-full" onChange={(event) => type('name', event.target.value)} data-rules-name="" />
      <Lines id={`${id}-words`} name="words" label={t('studio.contentRules.own.words')} hint={t('studio.contentRules.words.hint', { most: formatNumber(WORDS_MOST) })} value={text} rows={5} problem={isTouched ? wordsProblem : null} isSecret={isSecret} onChange={(value) => type('text', value)} />
      <TextField
        id={`${id}-pattern`} dir="ltr" label={t('studio.contentRules.own.patternLabel')} hint={t('studio.contentRules.own.patternHint', { most: formatNumber(LONGEST_OWN) })} value={pattern} maxLength={2_000} autoComplete="off" spellCheck={false}
        error={why === null ? null : t('studio.contentRules.own.patternWrong', { why })} className="w-full font-mono" onChange={(event) => type('pattern', event.target.value)} data-rules-pattern="" data-is-secret={isSecret ? '' : undefined}
      />
      <SeverityChoice
        name="own-severity" severity={severity}
        onChange={(next) => { setSeverity(next); if (next === null && then === 'by_severity') setThen('hide') }}
      />
      <Choice<NonNullable<OwnRule['then']>> name="own-then" label={t('studio.contentRules.then')} value={then} options={[...STRICTER_RULES, ...bySeverityOf(severity)].map((one) => [one, ruleWord(t, one)] as const)} onChange={setThen} />
      <button type="button" aria-expanded={byPlace !== null} onClick={() => setByPlace(byPlace ? null : {})} className="min-h-9 self-start rounded-md px-1 text-label-sm font-medium text-accent outline-none focus-visible:ring-2 focus-visible:ring-accent" data-rules-by-place="">{t(byPlace ? 'studio.contentRules.own.samePlaces' : 'studio.contentRules.own.byPlace')}</button>
      {byPlace && (
        <div className="grid min-w-0 gap-3 rounded-lg bg-sunken p-3 sm:grid-cols-2">
          {CONTENT_PLACES.map((place) => <Choice<NonNullable<OwnRule['then']>> key={place} label={t(`studio.contentRules.at.${place}`)} name={`own ${place}`} value={byPlace[place] ?? then} options={(['let_through', ...STRICTER_RULES, ...bySeverityOf(severity)] as const).map((one) => [one, ruleWord(t, one)] as const)} onChange={(one) => setByPlace(atPlace(byPlace, place, one))} />)}
        </div>
      )}
      <label className="flex min-w-0 items-start gap-2 text-label-sm">
        <input type="checkbox" checked={isSecret} onChange={() => setSecret(!isSecret)} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]" data-rules-make-secret="" />
        <span className="min-w-0">{t('studio.contentRules.own.makeSecret')}<span className="block text-secondary">{t('studio.contentRules.own.makeSecretMore')}</span></span>
      </label>
    </ChangeDialog>
  )
}

// ── names that stay readable ─────────────────────────────────────────────────

const READABLE_SHOWN = 12
export function Readable({ rules, edit }: CardProps) {
  const { t } = useTranslation()
  const all = rules.content?.readable ?? []
  const [isOpen, setOpen] = useState(false)
  const [showsAll, setShowsAll] = useState(false)
  const shown = showsAll ? all : all.slice(0, READABLE_SHOWN)
  return (
    <Card title={t('studio.contentRules.readable.title')} name="readable" aside={edit && <SecondaryButton onClick={() => setOpen(true)} className={SMALL_BUTTON} aria-label={t('studio.contentRules.readable.change')} data-rules-change="readable">{t('studio.contentRules.change')}</SecondaryButton>}>
      <p className="text-label-sm text-secondary">{t('studio.contentRules.readable.about')}</p>
      {all.length === 0 && <p className="text-label-sm" data-rules-none="readable">{t('studio.contentRules.readable.none')}</p>}
      {all.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-wrap gap-1.5" data-rules-readable={all.length}>
          {shown.map((name) => <li key={name} dir="auto" className="max-w-full rounded-full bg-fill-selected px-2.5 py-0.5 text-label-sm wrap-anywhere">{written(name)}</li>)}
        </ul>
      )}
      {all.length > READABLE_SHOWN && <button type="button" aria-expanded={showsAll} onClick={() => setShowsAll(!showsAll)} className={UNFOLD}>{showsAll ? t('studio.contentRules.readable.fewer') : t('studio.contentRules.readable.all', { number: formatNumber(all.length) })}</button>}
      {edit && isOpen && <ReadableDialog all={all} edit={edit} onClose={() => setOpen(false)} />}
    </Card>
  )
}

function ReadableDialog({ all, edit, onClose }: { all: readonly string[]; edit: Edit; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  /** The list as it was when the dialog opened. */
  const [was] = useState(all)
  const { fields: { text }, type, forget } = useUnsentFields(placeOf(edit, 'readable'), { text: was.join('\n') })
  const [isTouched, setTouched] = useState(false)
  const words = linesOf(text)
  const problem = useWordsProblem()(words, { least: WORD_LEAST, longest: LONGEST_READABLE, most: READABLE_MOST })
  return (
    <ChangeDialog
      name="readable" title={t('studio.contentRules.readable.change')} about={<p>{t('studio.contentRules.readable.about')}</p>} save={edit.save} forget={forget} onClose={onClose}
      change={() => {
        setTouched(true)
        return problem === null ? (now) => withContent(now, { readable: withWords(now.content?.readable, differenceOf(was, words)) }) : null
      }}
    >
      <Lines id={`${id}-readable`} name="readable" label={t('studio.contentRules.readable.label')} hint={t('studio.contentRules.words.hint', { most: formatNumber(READABLE_MOST) })} value={text} rows={10} problem={isTouched ? problem : null} onChange={(value) => type('text', value)} />
    </ChangeDialog>
  )
}
