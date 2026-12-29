/**
 * What an agent finds with a question, and why (KBS-5). Whoever changes the documents says what is right, tries other settings, and sees how many of the questions with a
 * known answer find it. With `?run=…&read=…`: what a run has asked, in the version of then.
 */
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { ApiError, type Client } from '../../api/client.ts'
import { withLateTexts } from '../../i18n/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { areaPath } from '../../state/address.ts'
import { type Shown, useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Waiting } from '../../ui/Page.tsx'
import { momentIn } from '../../ui/time.ts'
import { useHeard } from '../../ui/Voice.tsx'
import { basePath } from '../address.ts'
import { type HowSearched as How, writtenOf } from '../searching.ts'
import { type Answered, asOfRun, bodyOf, isSame, isSomething, LONGEST_QUESTION, type OfRun, type SearchAs, type Sent, type Tries, triesOf } from '../testing.ts'
import { listOf, standsOutside } from '../words.ts'
import type { OfBase } from './BasePage.tsx'
import { FoundParts } from './FoundParts.tsx'
import { KeepSettings, SettingsPanel, useWrittenHow, type WrittenHow } from './HowSearched.tsx'
import { Refused } from './Refused.tsx'

/** Below what somebody has asked, so it may come a moment later. A base in an index of the company has none. */
const KNOWN = { path: 'knowledge-bases/known-answers', load: async () => (await withLateTexts(import('./KnownAnswers.tsx'), 'bases', 'bases.known', 'bases.test', 'inside', 'sending', 'starts.form')).KnownAnswers }

export function TestSearch(of: OfBase) {
  const { base } = of
  const { t, language } = useTexts()
  const { may } = base
  if (!may.search && !may.change && !may.set) return <Notice>{t('bases.documents.notYours', { roles: listOf(language, [base.owner, ...base.editors, ...base.searchers]) })}</Notice>
  return may.change ? <WithSettings {...of} /> : <Tester {...of} settings={null} />
}

/** The settings beside it are those of the base, until this person writes others. */
function WithSettings(of: OfBase) {
  const { area, base } = of
  const how = useAnswer('knowledge_bases.settings', { params: { area: area.id, base: base.id } })
  if (!how.data) return how.error ? <ErrorNotice error={how.error} isPage /> : <Waiting isLost={how.isLost} />
  return <WithWritten {...of} how={how.data} knownHow={how} />
}
function WithWritten({ how, knownHow, ...of }: OfBase & { how: How; knownHow: Shown<How> }) {
  const mine = useWrittenHow(how)
  return <Tester {...of} settings={{ how, known: knownHow, mine }} />
}

interface State {
  sent: Sent
  /** Of the question before, until the new one is there. */
  answer: { of: Sent; found: Answered } | null
  isBusy: boolean
  /** `lost`: no answer came. */
  failure: ApiError | 'lost' | null
}
interface Remembered {
  question: string
  as: SearchAs
  state: State | null
}
/** What somebody has asked, for as long as the Console is open: whoever looks at a document comes back to what they have found. It is never written into the browser. */
const remembered = new WeakMap<Client, Map<string, Remembered>>()
function rememberedBy(client: Client): Map<string, Remembered> {
  const all = remembered.get(client) ?? new Map<string, Remembered>()
  remembered.set(client, all)
  return all
}

interface TesterProps extends OfBase {
  /** Null: this person only searches. */
  settings: { how: How; known: Shown<How>; mine: WrittenHow } | null
}

function Tester({ settings, ...of }: TesterProps) {
  const { area, me, base, known } = of
  const texts = useTexts()
  const { t } = texts
  const { client, address } = useConsole()
  usePlace()
  const query = address.query()
  const [run, read] = [query.get('run'), query.get('read')]
  const { may } = base
  const place = JSON.stringify([me, area.id, base.id])
  const before = useRef(rememberedBy(client).get(place)).current
  const [question, setQuestion] = useState(before?.question ?? '')
  const [as, setAs] = useState<SearchAs>(before?.as ?? (may.search ? 'me' : 'nobody'))
  const [state, setState] = useState<State | null>(before?.state && (before.state.answer || before.state.failure) ? { ...before.state, isBusy: false } : null)
  useEffect(() => void rememberedBy(client).set(place, { question, as, state }), [client, place, question, as, state])
  const [isMissing, setMissing] = useState(false)
  const [marks, setMarks] = useState(0)
  const field = useRef<HTMLInputElement>(null)
  const id = useId()
  const changed = settings?.mine.changed ?? null
  const tries: Tries = changed ? triesOf(changed) : {}
  const isWrongHow = settings !== null && changed === null

  const last = useRef<AbortController | null>(null)
  useEffect(() => () => last.current?.abort(), [])
  const ask = async (sent: Sent): Promise<void> => {
    last.current?.abort()
    const own = new AbortController()
    last.current = own
    setState((now) => ({ sent, answer: now?.answer ?? null, isBusy: true, failure: null }))
    const settle = (next: Partial<State>): void => {
      if (last.current === own && !own.signal.aborted) setState((now) => ({ sent, answer: now?.answer ?? null, failure: null, ...next, isBusy: false }))
    }
    try {
      const found = await client('knowledge_bases.search', { params: { area: area.id, base: base.id }, body: bodyOf(sent) }, { signal: own.signal, timeoutMs: 60_000 })
      settle({ answer: { of: sent, found } })
    } catch (error) {
      settle({ answer: null, failure: error instanceof ApiError ? error : 'lost' })
    }
  }
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    const asked = question.trim()
    setMissing(asked === '')
    if (asked === '') return field.current?.focus()
    if (isWrongHow) return
    if (run !== null) address.go(basePath(area.id, base.id, 'test'), { replace: true })
    void ask({ question: asked, as, tries, run: null })
  }

  const found = state?.answer?.found
  /** Whoever changes a setting and sees the same parts must not think that it does nothing. When another version answers since then, the list says itself in which one it was found. */
  const shown = state?.isBusy === false && run === null ? state.answer : null
  const isStale = shown !== null && shown.of.run === null && (JSON.stringify(shown.of.as) !== JSON.stringify(as) || (!isSame(shown.of.tries, tries) && (isSomething(tries) || shown.found.version === base.inUse)))
  useHeard(() => (found ? (found.parts.length === 0 ? t('bases.test.nothing') : t('bases.test.heard', { count: found.parts.length })) : null), { when: state?.answer, isAnswer: true })
  const form = useRef<HTMLDivElement>(null)
  const howId = useId()
  return (
    <section aria-label={t('bases.tab.test')}>
      <form role="search" onSubmit={submit} noValidate data-tour-at="test" className="mb-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-0 flex-1 basis-72 text-label">
            <span className="mb-1 block font-medium">{t('bases.test.question')}</span>
            <input ref={field} name="question" maxLength={LONGEST_QUESTION} autoComplete="off" value={question} aria-invalid={isMissing} aria-describedby={isMissing ? id : undefined} onChange={(event) => setQuestion(event.target.value)} className={FIELD} />
          </label>
          <SearchAsField area={area.id} base={base} me={me} chosen={as} onChoose={setAs} />
          <Button type="submit" look="main" disabled={state?.isBusy === true} aria-describedby={isWrongHow ? `${id}-how` : undefined}>
            {t('bases.test.go')}
          </Button>
        </div>
        {isMissing && (
          <p id={id} role="alert" className="mt-1 text-label font-medium text-destructive">
            {t('bases.test.question.missing')}
          </p>
        )}
        {isWrongHow && (
          <p id={`${id}-how`} className="mt-1 text-label font-medium">
            {t('bases.test.wrongHow')}
          </p>
        )}
      </form>
      {run !== null && read !== null && (
        <FromRun
          key={`${run} ${read}`}
          of={of}
          run={run}
          read={read}
          onKnown={(asked) => {
            const { as: whom } = asOfRun(asked, me, may.set)
            setQuestion(asked.question)
            setAs(whom)
            // nothing was in the base then, and what is there today would look like what was found
            if (asked.version !== null || (asked.inIndex && standsOutside(base))) void ask({ question: asked.question, as: whom, tries: {}, run: asked })
          }}
          onToday={() => {
            address.go(basePath(area.id, base.id, 'test'), { replace: true, isByPerson: true })
            void ask({ question: question.trim(), as, tries, run: null })
          }}
        />
      )}
      <div className={settings ? 'grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start' : ''}>
        <div className="min-w-0 space-y-4">
          {state?.isBusy && <Waiting label={t('bases.test.searches')} />}
          {state?.failure && (
            <div role="alert">
              {state.failure === 'lost' ? <Notice kind="bad">{t('bases.test.lost')}</Notice> : <Refused failure={{ error: state.failure, isHeard: true }} />}
              <Button className="mt-2" onClick={() => void ask(state.sent)}>
                {t('shell.again')}
              </Button>
            </div>
          )}
          {isStale && (
            <div className="flex flex-wrap items-center gap-3">
              <p className="min-w-0 text-label font-medium">{t('bases.test.stale')}</p>
              <Button disabled={isWrongHow} onClick={() => void ask({ question: shown.of.question, as, tries, run: null })}>
                {t('bases.test.stale.go')}
              </Button>
            </div>
          )}
          {state?.answer && !state.isBusy && (
            <FoundParts
              area={area}
              base={base}
              sent={state.answer.of}
              found={state.answer.found}
              onMarked={(next) => {
                setState((now) => (now?.answer ? { ...now, answer: { ...now.answer, found: next(now.answer.found) } } : now))
                setMarks((count) => count + 1)
              }}
            />
          )}
          {state === null && run === null && <p className="max-w-prose text-label text-secondary">{t(may.change && !standsOutside(base) ? 'bases.test.about' : 'bases.test.about.search')}</p>}
          {settings && !standsOutside(base) && <OpenPage page={KNOWN} of={of} marks={marks} tries={tries} onTry={(way) => settings.mine.change(writtenOf({ ...settings.mine.now, ...way }))} />}
        </div>
        {settings && (
          <aside aria-labelledby={howId} className="min-w-0 rounded-lg border bg-paper p-4">
            <h2 id={howId} className="mb-3 text-label-lg font-semibold">
              {t('bases.tab.how')}
            </h2>
            <div ref={form}>
              <SettingsPanel isShort isOutside={standsOutside(base)} written={settings.mine.written} wrong={settings.mine.wrong} models={settings.how.models} drafts={settings.how.drafts} onChange={settings.mine.change} />
            </div>
            {settings.mine.isDirty && <p className="mt-4 text-label text-secondary">{t(changed && (changed.length !== undefined || changed.shared !== undefined) ? 'bases.test.tries.length' : 'bases.test.tries')}</p>}
            <KeepSettings area={area.id} base={base} how={settings.how} known={settings.known} mine={settings.mine} form={form} refresh={async () => void (await Promise.all([settings.known.refresh(), known.refresh()]))} />
          </aside>
        )}
      </div>
    </section>
  )
}

/** So many people are in the list at once. In a larger area somebody looks for one by a part of the name. */
const PEOPLE_SHOWN = 100

function SearchAsField({ area, base, me, chosen, onChoose }: { area: string; base: OfBase['base']; me: string; chosen: SearchAs; onChoose(as: SearchAs): void }) {
  const { t } = useTexts()
  const { may } = base
  const value = typeof chosen === 'string' ? chosen : `person:${chosen.person}`
  return (
    <label className="min-w-0 basis-48 text-label max-sm:grow">
      <span className="mb-1 block font-medium">{t('bases.test.as')}</span>
      {may.set ? (
        <AsOther area={area} base={base} me={me} value={value} onChoose={onChoose} />
      ) : (
        <select value={value} onChange={(event) => onChoose(event.target.value as 'me' | 'nobody')} className={FIELD}>
          <option value="me">{t('bases.test.as.me')}</option>
          <option value="nobody">{t('bases.test.as.nobody')}</option>
        </select>
      )}
    </label>
  )
}

/** The owner and an administrator see what somebody else finds. The record of the area names them. */
function AsOther({ area, base, me, value, onChoose }: { area: string; base: OfBase['base']; me: string; value: string; onChoose(as: SearchAs): void }) {
  const { t } = useTexts()
  const [search, setSearch] = useState('')
  const known = useAnswer('knowledge_bases.people', { params: { area, base: base.id }, query: { limit: PEOPLE_SHOWN, ...(search.trim() !== '' && { search: search.trim() }) } })
  const last = useRef<Array<{ id: string; name: string; maySearch: boolean }>>([])
  if (known.data) last.current = known.data.people
  const isMany = useRef(false)
  isMany.current ||= last.current.length >= PEOPLE_SHOWN
  const [name, setName] = useState('')
  const people = last.current.filter(({ id }) => id !== me)
  const chosenId = value.startsWith('person:') ? value.slice('person:'.length) : null
  return (
    <>
      {isMany.current && <input type="search" value={search} maxLength={200} aria-label={t('bases.test.as.find')} placeholder={t('bases.test.as.find')} onChange={(event) => setSearch(event.target.value)} className={`${FIELD} mb-1`} />}
      <select
        value={value}
        onChange={({ target }) => {
          const next = target.value
          setName(target.selectedOptions[0]?.text ?? '')
          onChoose(next === 'me' || next === 'nobody' ? next : { person: next.slice('person:'.length) })
        }}
        className={FIELD}
      >
        {base.may.search && <option value="me">{t('bases.test.as.me')}</option>}
        <option value="nobody">{t('bases.test.as.nobody')}</option>
        {/* somebody whom the list does not show just now stays chosen */}
        {chosenId !== null && !people.some(({ id }) => id === chosenId) && <option value={value}>{name || visible(chosenId)}</option>}
        {people.map((one) => (
          <option key={one.id} value={`person:${one.id}`}>
            {one.maySearch ? visible(one.name) : t('bases.test.as.mayNot', { name: visible(one.name) })}
          </option>
        ))}
      </select>
    </>
  )
}

/** Which run it was, and what is different to the search of then. */
function FromRun({ of: { area, me, base }, run, read, onKnown, onToday }: { of: OfBase; run: string; read: string; onKnown(asked: OfRun): void; onToday(): void }) {
  const { t, language } = useTexts()
  const { data, error } = useAnswer('knowledge_bases.search_of_run', { params: { area: area.id, run, receipt: read } })
  const isAsked = useRef(false)
  useEffect(() => {
    if (!data || isAsked.current) return
    isAsked.current = true
    onKnown(data)
  }, [data])
  if (error) return <div className="mb-4"><Refused failure={{ error, isHeard: true }} /></div>
  if (!data) return null
  const { version, inIndex, at, person, whereOfCase } = data
  const when = momentIn(language, Date.parse(at), base.timeZone)
  const { isOther } = asOfRun(data, me, base.may.set)
  return (
    <div className="mb-4">
      <Notice title={t('bases.test.run')}>
        <p>
          {inIndex ? t(standsOutside(base) ? 'bases.test.run.index' : 'bases.test.run.indexGone', { at: when }) : version === null ? t('bases.test.run.empty', { at: when }) : t('bases.test.run.what', { at: when, version })}{' '}
          {person === null ? t('bases.test.run.nobody') : t('bases.test.run.person', { name: visible(person.name ?? person.id) })}
        </p>
        {isOther && <p>{t('bases.test.run.other')}</p>}
        {whereOfCase.length > 0 && <p>{t('bases.test.run.where', { count: whereOfCase.length, fields: new Intl.ListFormat(language, { type: 'conjunction' }).format(whereOfCase.map(({ field }) => visible(field))) })}</p>}
        <p className="mt-2 flex flex-wrap items-center gap-3">
          <Link to={areaPath(area.id, 'runs', run)} className="underline underline-offset-2 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
            {t('bases.test.run.open')}
          </Link>
          {version !== base.inUse && !(inIndex && standsOutside(base)) && <Button onClick={onToday}>{t('bases.test.run.today')}</Button>}
        </p>
      </Notice>
    </div>
  )
}
