/** `starts/<id>`: a person starts a run. The form has the fields of the input, and what the Runtime says about one stands beside it. */
import { useId, useMemo, useRef, useState, type FormEvent } from 'react'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { ApiError, type Answer, type BudgetTold } from '../../api/client.ts'
import { useFileDesk } from '../../files/FileField.tsx'
import { isOnItsWay } from '../../files/sending.ts'
import { problemOfCode } from '../../files/sending.ts'
import type { TextKey } from '../../i18n/index.ts'
import { useSend } from '../../inbox/use-send.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { toldSentence } from '../../runs/budget.ts'
import { codeOfStart, mayUseCode } from '../../ready-code/place.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { fieldProblem } from '../../ui/FormField.tsx'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { momentIn } from '../../ui/time.ts'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { draftOf, inputOf, placeFor, placesOf, takesFiles, type Draft } from '../input.ts'
import { namesOfRequests } from '../../api/names-of-requests.ts'
import { refusalText } from '../refusal.ts'
import { ForProgram } from './ForProgram.tsx'
import { InputFields } from './InputFields.tsx'

type Form = Answer<'starts.form'>
type Example = Form['examples'][number]
const schemaOf = ({ input }: Pick<Form, 'input'>): ObjectData => input as unknown as ObjectData
/** Who makes the key of a program, or builds it. */
const FOR_PROGRAMS: readonly string[] = ['operator', 'builder', 'administrator']

/** What the page calls what it does. The pages for employees have words of their own for it, say nothing of packages and programs, and start everything in the name of the person. */
export interface StartWords {
  title: TextKey
  go: TextKey
  real: TextKey
  started: TextKey
  there: TextKey
  toThere: TextKey
  toList: TextKey
  person: TextKey
}
const WORDS: StartWords = { title: 'starts.form.title', go: 'starts.form.go', real: 'starts.form.real', started: 'starts.form.started', there: 'starts.form.there', toThere: 'starts.form.toRun', toList: 'starts.form.toList', person: 'starts.form.person' }

export function StartByHand({ area, id, words }: { area: AreaOfMe; id: string; words?: StartWords }) {
  const { t } = useTexts()
  const { title, toList } = words ?? WORDS
  const known = useAnswer('starts.form', { params: { area: area.id, start: id } })
  // What a person has written stays, also when the start is gone meanwhile: the Runtime says so when they press the button
  const [data, setData] = useState(known.data)
  if (known.data && known.data !== data) setData(known.data)
  return (
    <>
      <Page title={data ? t(title, { title: visible(data.workflowTitle) }) : t('starts.form.start')} known={{ ...known, data, error: data ? null : known.error }} actions={!words && data && mayUseCode(area) && <LinkButton to={codeOfStart(area.id, id)}>{t('starts.code')}</LinkButton>}>
        {data && (
          <div className="space-y-4">
            <div className="max-w-3xl space-y-1">
              {data.title !== null && data.title !== data.workflowTitle && <p className="font-medium break-words">{visible(data.title)}</p>}
              {data.description !== null && <p className="break-words whitespace-pre-line">{visible(data.description)}</p>}
              {!words && <p className="text-label break-words text-secondary">{t('starts.form.package', { title: visible(data.packageTitle) })}</p>}
            </div>
            <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,48rem)_minmax(0,24rem)]">
              {data.kind === 'manual' ? <InputForm area={area.id} form={data} refresh={known.refresh} words={words ?? WORDS} isInTheirName={words !== undefined} /> : <Notice>{t('starts.form.notByHand')}</Notice>}
              {!words && data.files !== null && area.roles.some((role) => FOR_PROGRAMS.includes(role)) && takesFiles(schemaOf(data)) && <ForProgram area={area.id} form={data} />}
            </div>
          </div>
        )}
      </Page>
      <p className="mt-6">
        <Link to={areaPath(area.id, 'starts')} className="underline underline-offset-2">
          {t(toList)}
        </Link>
      </p>
    </>
  )
}

function InputForm({ area, form: { package: name, workflow, id, input, needsPerson, isInYourName, files, examples }, refresh, words, isInTheirName }: { area: string; form: Form; refresh(): Promise<void>; words: StartWords; isInTheirName: boolean }) {
  const texts = useTexts()
  const { t } = texts
  const { client, address, voice } = useConsole()
  const { state, send } = useSend(refresh)
  const element = useRef<HTMLFormElement>(null)
  const waitsId = useId()
  const focusOn = useFocusAfterDrawing()
  const schema = schemaOf({ input })
  /** One that the address names, such as the first example of a release that somebody tries. */
  const [example, setExample] = useState(() => examples.find((one) => one.id === address.query().get('example')) ?? null)
  const [draft, setDraft] = useState<Draft>(() => (example && draftOf(schema, example.input)) ?? {})
  const [problems, setProblems] = useState<ReadonlyMap<string, string>>(new Map())
  /** The run that the case had already. */
  const [there, setThere] = useState<string | null>(null)
  /** What is wrong stands in the row of a file. */
  const [isInRow, setIsInRow] = useState(false)
  const nameOf = useMemo(namesOfRequests, [])
  const desk = useFileDesk(area, files)
  /** Not every file is there yet, or somebody still looks into one. */
  const isComing = desk !== null && [...desk.known.values()].some(isOnItsWay)
  const isOff = state.kind === 'sends'
  const refusal = state.kind === 'error' ? state.error : null
  const refused = refusal && refusalText(refusal, problems.size > 0 || isInRow)

  // the budget of a person is that of whoever starts it here
  const budgetSays = (budget: BudgetTold, does: 'waits' | 'refused'): string => toldSentence(texts, budget, { does, isTheirs: true, moment: (at) => momentIn(texts.language, Date.parse(at)) })
  const show = (found: ReadonlyMap<string, string>, hasRows = false): void => {
    setProblems(found)
    setIsInRow(hasRows)
    if (found.size > 0 || hasRows) focusOn(() => firstWrong(element.current))
  }
  /** What the Runtime says about a field stands beside it. */
  const problemsIn = (fields: ApiError['fields'], sent: ReadonlyMap<string, string>): [found: Map<string, string>, hasRows: boolean] => {
    const places = placesOf(schema, draft, desk !== null)
    let hasRows = false
    const found = new Map<string, string>()
    for (const { field, code = 'not_possible', message } of fields) {
      // the row of the file says it
      const key = sent.get(field)
      if (key !== undefined && code.startsWith('file_')) {
        desk?.files.refuse(key, problemOfCode(code))
        hasRows = true
        continue
      }
      const place = placeFor(places, { field, code })
      if (place !== null && !found.has(place)) found.set(place, code === 'missing' || code === 'hidden' ? t(`starts.field.${code}`) : fieldProblem(texts, code, places.get(place), message))
    }
    return [found, hasRows]
  }
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    if (isComing) return
    const { input: given, unclear, files: sent } = inputOf(schema, draft, desk && ((key) => (desk.known.get(key)?.state === 'ready' ? desk.known.get(key)!.id : null)))
    setThere(null)
    if (unclear.length > 0) return show(new Map(unclear.map((place) => [place, t('inbox.field.unclear')])))
    const body = { input: given, package: name, trigger: id.slice(id.lastIndexOf('.') + 1), ...((needsPerson || isInTheirName) && { inMyName: true }) }
    void send(
      async () => {
        show(new Map())
        try {
          return await client('runs.start', { params: { area, workflow }, body }, { idempotencyKey: nameOf(body) })
        } catch (error) {
          if (error instanceof ApiError) show(...problemsIn(error.fields, sent))
          throw error
        }
      },
      ({ runId, isNew, waitsFor }) => {
        if (!isNew) return setThere(runId)
        desk?.files.handOver()
        address.go(areaPath(area, 'runs', runId))
        voice.say(waitsFor ? budgetSays(waitsFor, 'waits') : t(words.started))
      },
    )
  }
  const fill = (chosen: Example): void => {
    setExample(chosen)
    setDraft(draftOf(schema, chosen.input) ?? {})
    setProblems(new Map())
    voice.say(t('starts.form.example.filled', { title: visible(chosen.title) }))
  }
  /** The rows of a list have other numbers now. */
  const forget = (place: string): void => setProblems((all) => new Map([...all].filter(([one]) => !one.startsWith(`${place}.`))))
  return (
    <form ref={element} onSubmit={submit} noValidate className="space-y-5 rounded-lg border bg-paper px-4 py-4">
      {examples.length > 0 && Object.keys(schema.properties).length > 0 && <Examples examples={examples} filled={example} isOff={isOff} onFill={fill} />}
      {Object.keys(schema.properties).length === 0 && <p>{t('starts.form.nothing')}</p>}
      <InputFields schema={schema} draft={draft} onWrite={setDraft} problems={problems} isOff={isOff} forget={forget} desk={desk} />
      <p className="text-label">{t(words.real)}</p>
      {(needsPerson || isInYourName || isInTheirName) && <InYourName title={t(words.person)} connections={needsPerson?.connections ?? []} limits={needsPerson?.limits ?? []} questions={needsPerson?.questions ?? []} named={needsPerson?.named ?? []} />}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button type="submit" look="main" disabled={isOff || isComing} aria-describedby={isComing ? waitsId : undefined}>
          {t(words.go)}
        </Button>
        {isComing && (
          <p id={waitsId} className="text-label text-secondary">
            {t('starts.form.waitsForFiles')}
          </p>
        )}
      </div>
      <div role="alert" className="empty:hidden">
        {state.kind === 'unsure' && <Notice kind="bad">{t('starts.form.unsure')}</Notice>}
        {refused && (
          <Notice kind="bad" title={t(refused)}>
            {/* what a check of the area says is in the words of the area */}
            {refusal.reason === 'content_refused' && <p className="break-words">{visible(refusal.message)}</p>}
            {refusal.say !== null && <p className="mt-2 break-words whitespace-pre-line">{visible(refusal.say)}</p>}
            {refusal.budget && <p className="break-words">{budgetSays(refusal.budget, 'refused')}</p>}
          </Notice>
        )}
        {there !== null && (
          <Notice title={t(words.there)}>
            <Link to={areaPath(area, 'runs', there)} className="underline underline-offset-2">
              {t(words.toThere)}
            </Link>
          </Notice>
        )}
      </div>
      {refusal && !refused && <ErrorNotice error={refusal} />}
    </form>
  )
}

/** Nothing acts with somebody's rights before they have read that it does. */
function InYourName({ title, connections, limits, questions, named }: Required<NonNullable<Form['needsPerson']>> & { title: string }) {
  const { t, language } = useTexts()
  const list = (all: ReadonlyArray<{ title: string }>): string => new Intl.ListFormat(language).format(all.map(({ title }) => t('runs.quoted', { text: visible(title) })))
  return (
    <Notice title={title}>
      {connections.length > 0 && <p className="break-words">{t('starts.form.person.access', { names: list(connections) })}</p>}
      {limits.length > 0 && <p className="break-words">{t('starts.form.person.limits', { names: list(limits) })}</p>}
      {questions.length > 0 && <p className="break-words">{t('starts.form.person.questions', { names: list(questions) })}</p>}
      {named.length > 0 && <p className="break-words">{t('starts.form.person.named', { names: list(named) })}</p>}
    </Notice>
  )
}

/** The first on the page. Of a list or a group, its first field, or the button that makes one. */
function firstWrong(form: HTMLFormElement | null): HTMLElement | null | undefined {
  const wrong = form?.querySelector<HTMLElement>('[aria-invalid="true"], [data-field]:has([data-state="refused"])')
  return wrong?.matches('input, select, textarea') ? wrong : wrong?.querySelector<HTMLElement>('input, select, textarea, button')
}

/** Only in a Runtime for trials: inputs from the tests of the package, whose rows its made-up systems have. */
function Examples({ examples, filled, isOff, onFill }: { examples: readonly Example[]; filled: Example | null; isOff: boolean; onFill(chosen: Example): void }) {
  const { t } = useTexts()
  const id = useId()
  const [chosen, setChosen] = useState(filled ?? examples[0]!)
  return (
    <div className="space-y-2 rounded-lg bg-sunken px-3 py-3" data-examples={examples.length}>
      <label htmlFor={id} className="block font-medium">{t('starts.form.example.title')}</label>
      <p id={`${id}-about`} className="text-label text-secondary">{t('starts.form.example.about')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <select id={id} aria-describedby={`${id}-about`} className={`${FIELD} sm:w-auto sm:max-w-full sm:min-w-64 sm:flex-1`} value={chosen.id} disabled={isOff} onChange={({ target }) => setChosen(examples.find((one) => one.id === target.value)!)}>
          {examples.map((one) => <option key={one.id} value={one.id}>{visible(one.title)}</option>)}
        </select>
        <Button type="button" disabled={isOff} onClick={() => onFill(chosen)}>{t('starts.form.example.fill')}</Button>
      </div>
      {filled && <p className="text-label wrap-anywhere" data-example={filled.id}>{t('starts.form.example.filled', { title: visible(filled.title) })}</p>}
    </div>
  )
}
