/**
 * What an agent finds with a question, and why (KBS-5). Whoever changes the documents says what is right, tries other settings, and sees how many of the questions with a
 * known answer find it. With `?run=…&read=…`: what a run has asked, in the version of then.
 */
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { ApiError, type Client } from '../../api/client.ts'
import { withLateTexts } from '../../i18n/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { type Shown, useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Failed, Waiting } from '../../ui/Page.tsx'
import { useKeptBar } from '../../ui/use-kept-bar.ts'
import { useHeard } from '../../ui/Voice.tsx'
import { basePath } from '../address.ts'
import { type HowSearched as How, writtenOf } from '../searching.ts'
import { type Answered, asOfRun, bodyOf, isSame, isSomething, LONGEST_QUESTION, type OfRun, type SearchAs, type Sent, type Tries, triesOf } from '../testing.ts'
import { listOf, standsOutside } from '../words.ts'
import type { OfBase } from './BasePage.tsx'
import { AgeFields } from './AgeFields.tsx'
import { FoundParts } from './FoundParts.tsx'
import { KeepSettings, SettingsPanel, useWrittenHow, type WrittenHow } from './HowSearched.tsx'
import { Refused } from './Refused.tsx'
import { SearchAsField } from './SearchAs.tsx'
import { useMoved } from './use-moved.ts'

/** Below what somebody has asked, so it may come a moment later. A base in an index of the company has none. */
const KNOWN = { path: 'knowledge-bases/known-answers', load: async () => (await withLateTexts(import('./KnownAnswers.tsx'), 'bases', 'bases.age', 'bases.known', 'bases.test', 'inside', 'pieces', 'sending')).KnownAnswers }

/** Only for whoever comes from the page of a run. */
const FROM_RUN = { path: 'knowledge-bases/from-run', load: async () => (await withLateTexts(import('./FromRun.tsx'), 'bases', 'bases.test', 'inside', 'sending')).FromRun }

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
  if (!how.data) return how.error ? <Failed error={how.error} isPage /> : <Waiting isLost={how.isLost} />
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
  /** Somebody moves the slider: what is there stays until the new order comes. */
  isQuiet?: boolean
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

/** The slider with which newer documents count more: the parts beside it change their places while somebody moves it. */
function AgeCard({ area, base, mine }: { area: string; base: string; mine: WrittenHow }) {
  const { t } = useTexts()
  const id = useId()
  const days = useAnswer('knowledge_bases.days', { params: { area, base } })
  return (
    <section aria-labelledby={id} className="rounded-lg border bg-paper p-4">
      <h2 id={id} className="mb-2 text-label-lg font-semibold">
        {t('bases.age')}
      </h2>
      <AgeFields named={id} written={mine.written.age} wrong={mine.wrong.age} days={days.data?.days} onChange={(age) => mine.change({ age })} />
    </section>
  )
}

interface TesterProps extends OfBase {
  /** Null: this person only searches. */
  settings: { how: How; known: Shown<How>; mine: WrittenHow } | null
}

const withoutAge = ({ age: _, ...tries }: Tries): Tries => tries

function Tester({ settings, ...of }: TesterProps) {
  const { area, me, base, known } = of
  const texts = useTexts()
  const { t } = texts
  const { client, address, lasting } = useConsole()
  usePlace()
  const query = address.query()
  const [run, read] = [query.get('run'), query.get('read')]
  const { may } = base
  const place = JSON.stringify([me, area.id, base.id])
  const before = useRef(rememberedBy(lasting).get(place)).current
  const [question, setQuestion] = useState(before?.question ?? '')
  const [as, setAs] = useState<SearchAs>(before?.as ?? (may.search ? 'me' : 'nobody'))
  const [state, setState] = useState<State | null>(before?.state && (before.state.answer || before.state.failure) ? { ...before.state, isBusy: false } : null)
  useEffect(() => void rememberedBy(lasting).set(place, { question, as, state }), [lasting, place, question, as, state])
  const [isMissing, setMissing] = useState(false)
  const [marks, setMarks] = useState(0)
  const field = useRef<HTMLInputElement>(null)
  const id = useId()
  const changed = settings?.mine.changed ?? null
  const tries: Tries = changed ? triesOf(changed) : {}
  const isWrongHow = settings !== null && changed === null

  const last = useRef<AbortController | null>(null)
  useEffect(() => () => last.current?.abort(), [])
  const ask = async (sent: Sent, isQuiet = false): Promise<void> => {
    last.current?.abort()
    const own = new AbortController()
    last.current = own
    setState((now) => ({ sent, answer: now?.answer ?? null, isBusy: true, isQuiet, failure: null }))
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
  const isOther = shown !== null && shown.of.run === null && JSON.stringify(shown.of.as) !== JSON.stringify(as)
  /** Only how much the age counts is another one: then the parts change their places by themselves. */
  const isMoved = shown !== null && shown.of.run === null && !isOther && !isWrongHow && !isSame(shown.of.tries, tries) && isSame(withoutAge(shown.of.tries), withoutAge(tries))
  const isStale = shown !== null && shown.of.run === null && !isMoved && (isOther || (!isSame(shown.of.tries, tries) && (isSomething(tries) || shown.found.version === base.inUse)))
  useMoved(isMoved ? JSON.stringify(tries.age ?? null) : null, () => void ask({ question: shown!.of.question, as, tries, run: null }, true))
  useHeard(() => (found ? (found.parts.length === 0 ? t('bases.test.nothing') : t('bases.test.heard', { count: found.parts.length })) : null), { when: state?.answer, isAnswer: true })
  const form = useRef<HTMLElement>(null)
  const bar = useKeptBar()
  const howId = useId()
  return (
    <section aria-label={t('bases.tab.test')}>
      <form role="search" onSubmit={submit} noValidate data-tour-at="test" className="mb-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-0 flex-1 basis-72 text-label">
            <span className="mb-1 block font-medium">{t('bases.test.question')}</span>
            <input ref={field} name="question" maxLength={LONGEST_QUESTION} autoComplete="off" value={question} aria-invalid={isMissing} aria-describedby={isMissing ? id : undefined} onChange={(event) => setQuestion(event.target.value)} className={FIELD} />
          </label>
          <SearchAsField area={area.id} base={base.id} may={may} me={me} chosen={as} onChoose={setAs} />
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
        <OpenPage
          page={FROM_RUN}
          key={`${run} ${read}`}
          area={area.id}
          me={me}
          mayBeOther={may.set}
          base={base}
          timeZone={base.timeZone}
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
          {state?.isBusy && !state.isQuiet && <Waiting label={t('bases.test.searches')} />}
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
          {state?.answer && (!state.isBusy || state.isQuiet) && (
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
          <aside aria-label={t('bases.tab.how')} ref={form} className="min-w-0 space-y-4">
            <AgeCard area={area.id} base={base.id} mine={settings.mine} />
            {/* always at the same place, and in sight for whoever changes something further down */}
            <div ref={bar} data-kept-bar="top" className={settings.mine.isDirty ? 'sticky top-2 z-10 rounded-lg border bg-paper p-4 pt-0 shadow-sm' : ''}>
              {settings.mine.isDirty && <p className="pt-4 text-label text-secondary">{t(changed && (changed.length !== undefined || changed.shared !== undefined) ? 'bases.test.tries.length' : 'bases.test.tries')}</p>}
              <KeepSettings area={area.id} base={base} how={settings.how} known={settings.known} mine={settings.mine} form={form} refresh={async () => void (await Promise.all([settings.known.refresh(), known.refresh()]))} />
            </div>
            <section aria-labelledby={howId} className="rounded-lg border bg-paper p-4">
              <h2 id={howId} className="mb-3 text-label-lg font-semibold">
                {t('bases.tab.how')}
              </h2>
              <SettingsPanel isShort days="elsewhere" isOutside={standsOutside(base)} written={settings.mine.written} wrong={settings.mine.wrong} models={settings.how.models} drafts={settings.how.drafts} onChange={settings.mine.change} />
            </section>
          </aside>
        )}
      </div>
    </section>
  )
}
