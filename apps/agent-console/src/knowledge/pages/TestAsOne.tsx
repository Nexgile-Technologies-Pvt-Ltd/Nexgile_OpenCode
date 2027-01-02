/**
 * What an agent finds in several knowledge bases that it searches as one (KNW-8): which of them were asked and why, what they gave in one order, and how often the
 * known questions reach the right base. With `?run=…&read=…`: what a run has asked, in the versions of then.
 */
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { ApiError, type Client } from '../../api/client.ts'
import { withLateTexts } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { LinkButton } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page, Waiting } from '../../ui/Page.tsx'
import { useHeard } from '../../ui/Voice.tsx'
import { type AsOne, asOneIn, asOnePath, basePath, basesPath } from '../address.ts'
import { type Age, ageOf, agesToMeasure, isSameAge, type WrittenAge, wrongAge } from '../age.ts'
import { asOfRun, LONGEST_QUESTION, type OfRun, type SearchAs } from '../testing.ts'
import { type BaseInGroups, groupFrom, groupName, groupOf, type Groups, inQuery, type SearchedAsOne, wordOf } from '../together.ts'
import { BackToBases } from './BackToBases.tsx'
import { HowChosen } from './HowChosen.tsx'
import { Refused } from './Refused.tsx'
import { RightBase } from './RightBase.tsx'
import { SearchAsField } from './SearchAs.tsx'
import { useMoved } from './use-moved.ts'

const CHOSEN = { path: 'knowledge-bases/as-one-chosen', load: async () => (await withLateTexts(import('./ChosenBases.tsx'), 'bases', 'bases.test', 'bases.together')).ChosenBases }
const FOUND = { path: 'knowledge-bases/as-one-found', load: async () => (await withLateTexts(import('./FoundAsOne.tsx'), 'bases', 'bases.age', 'bases.test', 'bases.together', 'documents', 'files', 'inbox.files', 'inbox.values', 'inside', 'sending')).FoundAsOne }
const FROM_RUN = { path: 'knowledge-bases/as-one-from-run', load: async () => (await withLateTexts(import('./FromRun.tsx'), 'bases', 'bases.test', 'files', 'inside', 'sending')).FromRun }

const AGE = { path: 'knowledge-bases/as-one-age', load: async () => (await withLateTexts(import('./AgeOfGroup.tsx'), 'bases', 'bases.age', 'files', 'inside', 'sending')).AgeOfGroup }
const AGAINST = { path: 'knowledge-bases/as-one-against', load: async () => (await withLateTexts(import('./AgainstKnown.tsx'), 'bases', 'bases.age', 'bases.known', 'bases.measured', 'bases.test', 'bases.together')).AgainstKnown }

export interface OfGroup {
  area: AreaOfMe
  me: string
  group: AsOne
  /** Those of the group that are for this person, as far as the list of the area knows them. */
  bases: readonly BaseInGroups[]
  timeZone: string
}

export function TestAsOne({ area, me }: { area: AreaOfMe; me: string }) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const known = useAnswer('knowledge_groups.list', { params: { area: area.id } })
  const { data } = known
  const first = data?.groups[0]
  const group = asOneIn(address.query()) ?? (first ? groupOf(first) : null)
  const bases = data && group ? basesIn(data, group) : []
  return (
    <Page title={t('bases.tab.test')} of={t('bases.title')} above={<BackToBases area={area.id} />} known={known}>
      <p className="-mt-3 mb-4 text-secondary sm:-mt-5">{t('bases.together.about')}</p>
      {data &&
        (group ? (
          <Tester key={wordOf(group)} area={area} me={me} group={group} bases={bases} timeZone={data.timeZone} known={data} />
        ) : (
          <div className="max-w-prose space-y-4 rounded-lg border bg-paper p-4">
            <SearchIn area={area.id} known={data} group={null} />
            <p className="text-label text-secondary">{t('bases.together.none')}</p>
          </div>
        ))}
      <AreaClock timeZone={data?.timeZone} />
    </Page>
  )
}

/** Whoever makes a package names bases that no package has together yet, so the address can name them too. */
function basesIn({ groups, bases }: Groups, group: AsOne): BaseInGroups[] {
  const ids = new Set('label' in group ? groups.find(({ label }) => label === group.label)?.bases : group.bases)
  return bases.filter(({ id }) => ids.has(id))
}

/** A label, the bases of a package, or one base alone, which has a page of its own. */
function SearchIn({ area, known, group }: { area: string; known: Groups; group: AsOne | null }) {
  const texts = useTexts()
  const { t } = texts
  const { address } = useConsole()
  const chosen = group && wordOf(group)
  const groups = known.groups.map((one) => ({ word: wordOf(groupOf(one)), name: groupName(texts, groupOf(one), known.bases, one.bases.length) }))
  return (
    <label className="min-w-0 basis-80 text-label max-sm:grow">
      <span className="mb-1 block font-medium">{t('bases.together.in')}</span>
      <select
        value={chosen ?? ''}
        onChange={({ target: { value } }) => {
          const next = groupFrom(value)
          address.go(next ? asOnePath(area, next) : basePath(area, value, 'test'), { isByPerson: true })
        }}
        className={FIELD}
      >
        {chosen === null && <option value="">{t('bases.together.choose')}</option>}
        <optgroup label={t('bases.together.groups')}>
          {group && !groups.some(({ word }) => word === chosen) && <option value={chosen!}>{groupName(texts, group, known.bases, null)}</option>}
          {groups.map(({ word, name }) => (
            <option key={word} value={word}>
              {name}
            </option>
          ))}
        </optgroup>
        <optgroup label={t('bases.together.single')}>
          {known.bases.map(({ id, title }) => (
            <option key={id} value={id}>
              {visible(title)}
            </option>
          ))}
        </optgroup>
      </select>
    </label>
  )
}

export interface SentAsOne {
  question: string
  as: SearchAs
  /** For all bases. Undefined: each counts it as its settings say. */
  age: Age | null | undefined
  /** The run whose search it is, with what it had then. Null: somebody asks themselves. */
  run: Pick<OfRun, 'by' | 'limit' | 'age' | 'where' | 'isForDecision'> & { versions: Record<string, number> } | null
}
interface State {
  sent: SentAsOne
  /** Of the question before, until the new one is there. */
  answer: { of: SentAsOne; found: SearchedAsOne } | null
  isBusy: boolean
  /** Somebody moves the slider: what is there stays until the new order comes. */
  isQuiet?: boolean
  /** `lost`: no answer came. */
  failure: ApiError | 'lost' | null
}
interface Remembered {
  question: string
  as: SearchAs
  /** What the slider says. Null: nobody has moved it. */
  written: WrittenAge | null
  state: State | null
}
/** What somebody has asked, for as long as the Console is open: whoever looks at a document comes back to what they have found. It is never written into the browser. */
const remembered = new WeakMap<Client, Map<string, Remembered>>()
function rememberedBy(client: Client): Map<string, Remembered> {
  const all = remembered.get(client) ?? new Map<string, Remembered>()
  remembered.set(client, all)
  return all
}

function Tester({ known, ...of }: OfGroup & { known: Groups }) {
  const { area, me, group, bases, timeZone } = of
  const { t } = useTexts()
  const { client, address } = useConsole()
  const query = address.query()
  const [run, read] = [query.get('run'), query.get('read')]
  const place = JSON.stringify([me, area.id, wordOf(group)])
  const before = useRef(rememberedBy(client).get(place)).current
  const may = { search: bases.some(({ maySearch }) => maySearch), set: bases.some(({ maySet }) => maySet) }
  const [question, setQuestion] = useState(before?.question ?? '')
  const [as, setAs] = useState<SearchAs>(before?.as ?? (may.search || !may.set ? 'me' : 'nobody'))
  const [state, setState] = useState<State | null>(before?.state && (before.state.answer || before.state.failure) ? { ...before.state, isBusy: false } : null)
  const [written, setWritten] = useState<WrittenAge | null>(before?.written ?? null)
  useEffect(() => void rememberedBy(client).set(place, { question, as, written, state }), [client, place, question, as, written, state])
  const ages = useAnswer('knowledge_groups.days', { params: { area: area.id }, query: inQuery(group) })
  const isWrongAge = written !== null && wrongAge(written) !== undefined
  const age = written === null || isWrongAge ? undefined : ageOf(written)
  const [isMissing, setMissing] = useState(false)
  const [marks, setMarks] = useState(0)
  const field = useRef<HTMLInputElement>(null)
  const id = useId()

  const last = useRef<AbortController | null>(null)
  useEffect(() => () => last.current?.abort(), [])
  const ask = async (sent: SentAsOne, isQuiet = false): Promise<void> => {
    last.current?.abort()
    const own = new AbortController()
    last.current = own
    setState((now) => ({ sent, answer: now?.answer ?? null, isBusy: true, isQuiet, failure: null }))
    const settle = (next: Partial<State>): void => {
      if (last.current === own && !own.signal.aborted) setState((now) => ({ sent, answer: now?.answer ?? null, failure: null, ...next, isBusy: false }))
    }
    const { run: from } = sent
    try {
      const found = await client(
        'knowledge_groups.search',
        {
          params: { area: area.id },
          body: {
            in: 'label' in group ? group : { bases: [...group.bases] }, question: sent.question, ...(sent.age !== undefined && { age: sent.age }), ...(sent.as !== 'me' && { as: sent.as }),
            ...(from && { isForDecision: from.isForDecision, versions: from.versions, ...(from.by !== null && { by: from.by }), ...(from.limit !== null && { limit: from.limit }), ...(from.age !== null && { ageAsRead: from.age }), ...(from.where.length > 0 && { where: from.where }) }),
          },
        },
        { signal: own.signal, timeoutMs: 60_000 },
      )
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
    if (run !== null) address.go(asOnePath(area.id, group), { replace: true })
    void ask({ question: asked, as, age, run: null })
  }

  const answer = state?.answer ?? null
  const shown = state?.isBusy === false && run === null ? answer : null
  const isMoved = shown !== null && !isWrongAge && JSON.stringify(shown.of.as) === JSON.stringify(as) && (shown.of.age === undefined || age === undefined ? shown.of.age !== age : !isSameAge(shown.of.age, age))
  useMoved(isMoved ? JSON.stringify(age ?? 'as it is') : null, () => void ask({ question: shown!.of.question, as, age, run: null }, true))
  const isStale = answer !== null && state?.isBusy === false && run === null && JSON.stringify(answer.of.as) !== JSON.stringify(as)
  useHeard(() => (answer ? (answer.found.parts.length === 0 ? t('bases.test.nothing') : t('bases.test.heard', { count: answer.found.parts.length })) : null), { when: answer, isAnswer: true })
  const owned = bases.find(({ maySet }) => maySet)
  return (
    <>
      <form role="search" onSubmit={submit} noValidate className="mb-4 rounded-lg border bg-paper p-4">
        <div className="flex flex-wrap items-end gap-3">
          <SearchIn area={area.id} known={known} group={group} />
          <label className="min-w-0 flex-1 basis-72 text-label">
            <span className="mb-1 block font-medium">{t('bases.test.question')}</span>
            <input ref={field} name="question" maxLength={LONGEST_QUESTION} autoComplete="off" value={question} aria-invalid={isMissing} aria-describedby={isMissing ? id : undefined} onChange={(event) => setQuestion(event.target.value)} className={FIELD} />
          </label>
          <SearchAsField area={area.id} base={(owned ?? bases[0])?.id ?? ''} isOneOfMany may={may} me={me} chosen={as} onChoose={setAs} />
          <Button type="submit" look="main" disabled={state?.isBusy === true}>
            {t('bases.test.go')}
          </Button>
        </div>
        {isMissing && (
          <p id={id} role="alert" className="mt-1 text-label font-medium text-destructive">
            {t('bases.test.question.missing')}
          </p>
        )}
        {answer && (!state?.isBusy || state.isQuiet) && <OpenPage page={CHOSEN} area={area.id} bases={bases} found={answer.found} />}
      </form>
      {run !== null && read !== null && (
        <OpenPage
          page={FROM_RUN}
          key={`${run} ${read}`}
          area={area.id}
          me={me}
          mayBeOther={may.set}
          base={null}
          timeZone={timeZone}
          run={run}
          read={read}
          onKnown={(asked) => {
            const { as: whom } = asOfRun(asked, me, may.set)
            setQuestion(asked.question)
            setAs(whom)
            void ask({ question: asked.question, as: whom, age: undefined, run: { ...asked, versions: asked.group?.versions ?? {} } })
          }}
          onToday={() => {
            address.go(asOnePath(area.id, group), { replace: true, isByPerson: true })
            void ask({ question: question.trim(), as, age, run: null })
          }}
        />
      )}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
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
              <p className="min-w-0 text-label font-medium">{t('bases.together.stale')}</p>
              <Button onClick={() => void ask({ question: answer.of.question, as, age, run: null })}>{t('bases.test.stale.go')}</Button>
            </div>
          )}
          {answer && (!state?.isBusy || state.isQuiet) && (
            <OpenPage
              page={FOUND}
              {...of}
              question={answer.of.question}
              found={answer.found}
              onMarked={(next) => {
                setState((now) => (now?.answer ? { ...now, answer: { ...now.answer, found: next(now.answer.found) } } : now))
                setMarks((count) => count + 1)
              }}
            />
          )}
          {state === null && run === null && <p className="max-w-prose text-label text-secondary">{t(bases.some(({ mayChange }) => mayChange) ? 'bases.test.about' : 'bases.test.about.search')}</p>}
          {bases.length === 0 && (
            <p>
              <LinkButton to={basesPath(area.id)}>{t('bases.title')}</LinkButton>
            </p>
          )}
        </div>
        <aside aria-label={t('bases.together.choice')} className="min-w-0 space-y-4">
          {bases.length > 0 && <OpenPage page={AGE} area={area.id} bases={bases} known={ages} written={written} onChange={setWritten} />}
          {bases.length > 0 && ages.data && <OpenPage page={AGAINST} area={area} group={group} bases={ages.data.bases} age={age} />}
          <RightBase {...of} marks={marks} ages={agesToMeasure(age, ages.data?.bases ?? [])} />
          <HowChosen area={area} timeZone={timeZone} />
        </aside>
      </div>
    </>
  )
}
