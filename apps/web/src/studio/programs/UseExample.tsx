/** The example of the page "Use it from a program" with what is chosen for it, the way to a key and a try, and the settings for a program of another platform (TLK-3). It is made here, from the files of the version and what the Runtime has said. */
import { type ReactNode, useDeferredValue, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Download, ExternalLink } from 'lucide-react'
import { fieldPlaces } from '@nexgile/agent-spec/make-tests'
import {
  type Chosen, chosenIn, type Code, CODE_LANGUAGES, CODE_VARIABLES, CODE_WAYS, type CodeCannot, type CodeFacts, type CodeRight, type CodeWish, hookFor, jsonOf, kitLine, projectLine, readyCode, runLine, saidTo, setLine, settingsOf, SHELLS,
  treeOf, withoutFiles,
} from '@nexgile/agent-spec/program-code'
import type { PackageFacts } from '@nexgile/agent-spec/program-facts'
import { INSTALL_LINES, librariesFor, PROGRAM_LIBRARIES_FILES, PROGRAM_LIBRARY_NAMES } from '@nexgile/agent-spec/program-libraries'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { written } from '@nexgile/agent-spec/signs'
import { isWindows } from '@/lib/platform'
import { Notice, PRIMARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { SaidHere } from '../changes/parts'
import { CARD, SECTION_TITLE } from '../layout'
import { saveAs } from '../save-as'
import { FIELD, LABEL } from '../tests/parts'
import { InputForm } from '../try/InputForm'
import { draftOf, type InputDraft, readInput } from '../try/input'
import { CODE, CopiedLine, CopyButton, ExampleTabs, LINK, type Copied } from './parts'
import { type CalledAt, codeFactsOf, consolePageOf, EXAMPLE_ADDRESS, isAddressExpected, type UsedOne } from './use-it'

const nameOf = (language: Chosen['language']): string => (language === 'curl' ? 'cURL' : PROGRAM_LIBRARY_NAMES[language])
const VALUE = 'font-mono wrap-anywhere [font-variant-ligatures:none]'
const CHIP = 'relative inline-flex min-h-8 max-w-full cursor-pointer items-center rounded-full border border-border bg-raised px-3 py-0.5 text-label-sm hover:bg-fill-hover has-[:checked]:border-accent has-[:checked]:bg-accent-tint has-[:checked]:font-semibold has-[:checked]:text-accent has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent has-[:focus-visible]:ring-offset-2 pointer-coarse:min-h-11'
/** The most letters of a message to an agent. */
const MOST_LETTERS = 20_000

export interface ExampleProps {
  of: UsedOne
  known: PackageFacts
  called: CalledAt
  /** The Runtime has said where it is, and programs can use something there. */
  isKnown: boolean
  /** What stands in the address of the page. */
  query: URLSearchParams
  go(more: Record<string, string>): void
}

export function Example({ of, known, called, isKnown, query, go }: ExampleProps) {
  const { t } = useTranslation()
  const id = useId()
  const chosen = chosenIn(query, isWindows)
  const { way, language, shell } = chosen
  const { address, area, programs } = called
  const facts = useMemo(() => codeFactsOf(known, of, { address, area, programs }), [known, of, address, area, programs])
  const own = useOwn(facts, way)
  const typed = useDeferredValue(own.wish)
  const code = useMemo(() => readyCode(facts, { ...typed, way, language, shell }), [facts, typed, way, language, shell])
  const [copied, setCopied] = useState<Copied>(null)
  const change = (more: Record<string, string>) => {
    setCopied(null)
    go(more)
  }
  const page = consolePageOf(called, of, chosen)
  const name = t('studio.useIt.code', { language: nameOf(language) })
  return (
    <>
      <Ways kind={facts.kind} chosen={way} onChoose={(way) => change({ way })} />
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 sm:gap-6 xl:grid-cols-[minmax(0,5fr)_minmax(0,3fr)]">
        <section aria-labelledby={`${id}-title`} className={CARD} data-use-it-example={code.kind === 'code' ? `${way} ${language}` : code.why}>
          <h2 id={`${id}-title`} className="sr-only">{t('studio.useIt.example')}</h2>
          {code.kind === 'cannot' ? <Cannot why={code.why} page={isKnown ? page : null} onA2a={() => change({ way: 'a2a' })} /> : (
            <>
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <ExampleTabs id={id} names={CODE_LANGUAGES} open={language} nameOf={nameOf} onOpen={(one) => change({ in: one })} />
                <CopyButton text={code.text.trimEnd()} name="use-it" label={t('studio.useIt.copy', { language: nameOf(language) })} copied={copied} onCopied={setCopied} />
              </div>
              <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${language}`} className="flex min-w-0 flex-col gap-3">
                <pre key={`${language} ${shell} ${way}`} dir="ltr" tabIndex={0} role="region" aria-label={name} className={`${CODE} max-h-[36rem]`} data-use-it-code=""><code>{code.text.trimEnd()}</code></pre>
                <CopiedLine copied={copied} />
                {!isKnown && address === EXAMPLE_ADDRESS && <p className="text-label-sm" data-use-it-made-up="">{t('studio.useIt.madeUp', { address })}</p>}
                {isAddressExpected(called, code.needs) && <p className="text-label-sm" data-use-it-expected="">{t('studio.useIt.expected')}</p>}
                <Before chosen={chosen} onShell={(shell) => change({ shell })} code={code} hook={own.typed.hook?.trim() || hookFor(facts)} />
                <OwnValues own={own} facts={facts} way={way} />
              </div>
            </>
          )}
        </section>
        <div className="flex min-w-0 flex-col gap-4 sm:gap-6">
          {code.kind === 'code' && <KeyAndTry needs={code.needs} facts={facts} page={isKnown ? page : null} />}
          <Settings facts={facts} />
          <section aria-label={t('studio.useIt.tests')} className={CARD}>
            <p className="text-label-sm"><span className="me-1.5 inline-flex w-fit items-center rounded-full border border-success/40 bg-success/10 px-2 py-0.5 font-medium text-[color:var(--success-text)]">{t('studio.useIt.tests')}</span>{t('studio.useIt.tests.what')}</p>
          </section>
        </div>
      </div>
    </>
  )
}

const WAYS = {
  stream: { agent: 'studio.useIt.way.stream.agent', workflow: 'studio.useIt.way.stream.workflow' }, wait: 'studio.useIt.way.wait', told: 'studio.useIt.way.told', file: 'studio.useIt.way.file', answer: 'studio.useIt.way.answer',
  a2a: 'studio.useIt.way.a2a', mcp: 'studio.useIt.way.mcp',
} as const satisfies Record<Chosen['way'], string | Record<CodeFacts['kind'], string>>

/** What somebody wants to do: that decides about the example and the rights of the key. */
function Ways({ kind, chosen, onChoose }: { kind: CodeFacts['kind']; chosen: Chosen['way']; onChoose(way: Chosen['way']): void }) {
  const { t } = useTranslation()
  const name = useId()
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1 flex min-h-8 items-center text-label-sm text-secondary sm:float-start sm:me-3 sm:mb-0 pointer-coarse:min-h-11">{t('studio.useIt.ways')}</legend>
      <div className="flex min-w-0 flex-wrap gap-2">
        {CODE_WAYS.map((way) => (
          <label key={way} className={CHIP}>
            <input type="radio" name={name} checked={chosen === way} onChange={() => onChoose(way)} className="absolute inset-0 cursor-pointer opacity-0" data-use-it-way={way} />
            <span className="min-w-0 wrap-anywhere">{t(way === 'stream' ? WAYS.stream[kind] : WAYS[way])}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

const CANNOT = {
  no_start_for_programs: ['studio.useIt.cannot.onlyPeople', 'studio.useIt.cannot.onlyPeople.then'], needs_person: ['studio.useIt.cannot.needsPerson', 'studio.useIt.cannot.needsPerson.then'],
  asks_nothing: ['studio.useIt.cannot.asksNothing', 'studio.useIt.cannot.asksNothing.then'], takes_no_file: ['studio.useIt.cannot.takesNoFile', 'studio.useIt.cannot.takesNoFile.then'],
  files_off: ['studio.useIt.cannot.filesOff', 'studio.useIt.cannot.filesOff.then'], a2a_off: ['studio.useIt.cannot.a2aOff', 'studio.useIt.cannot.a2aOff.then'], not_open: ['studio.useIt.cannot.notOpen', 'studio.useIt.cannot.notOpen.then'],
  no_host: ['studio.useIt.cannot.notOpen', 'studio.useIt.cannot.notOpen.then'], no_chat: ['studio.useIt.cannot.noChat', 'studio.useIt.cannot.noChat.then'], file_in_list: ['studio.useIt.cannot.fileInList', 'studio.useIt.cannot.fileInList.then'],
} as const satisfies Record<CodeCannot, readonly [string, string]>

/** Why there is no example, and what somebody can do about it. */
function Cannot({ why, page, onA2a }: { why: CodeCannot; page: string | null; onA2a(): void }) {
  const { t } = useTranslation()
  const [what, then] = CANNOT[why]
  return (
    <div className="flex min-w-0 flex-col items-start gap-3">
      <Notice tone="info"><strong className="block font-semibold">{t(what)}</strong>{t(then)}</Notice>
      {(why === 'no_start_for_programs' || why === 'needs_person') && <SecondaryButton onClick={onA2a}>{t('studio.useIt.way.a2a')}</SecondaryButton>}
      {why === 'not_open' && <ToConsole page={page} />}
    </div>
  )
}
/** The same page in the Console of the Runtime. Without its address, where it is there. */
function ToConsole({ page, isMain = false }: { page: string | null; isMain?: boolean }) {
  const { t } = useTranslation()
  if (page === null) return <p className="text-label-sm text-secondary" data-use-it-no-console="">{t('studio.useIt.console.where')}</p>
  return (
    <a href={page} target="_blank" rel="noreferrer noopener" className={isMain ? `${PRIMARY_BUTTON_CLASS} w-fit gap-2` : LINK} data-use-it-console="">
      <ExternalLink aria-hidden="true" className="size-4 shrink-0" />{t('studio.useIt.console')}<span className="sr-only"> {t('studio.programs.build.newTab')}</span>
    </a>
  )
}

type Ready = Extract<Code, { kind: 'code' }>
/** What has to be there before the example runs the first time. */
function Before({ chosen: { language, shell }, onShell, code, hook }: { chosen: Chosen; onShell(shell: Chosen['shell']): void; code: Ready; hook: string }) {
  const { t } = useTranslation()
  const id = useId()
  const { version } = librariesFor(null)
  const rows: Array<[string, ReactNode]> = []
  if (language !== 'curl' && code.uses.library) {
    rows.push([t('studio.useIt.before.library'), version !== null ? <code className={VALUE}>{INSTALL_LINES[language](version)}</code> : <>{t('studio.programs.libraries.none')} <a href={PROGRAM_LIBRARIES_FILES} target="_blank" rel="noreferrer noopener" className={`${LINK} underline`}>{t('studio.programs.libraries.fileTake')}</a>.</>])
  }
  if (language !== 'curl' && code.uses.mcp) rows.push([t('studio.useIt.before.kit'), <code className={VALUE}>{kitLine(language)}</code>])
  rows.push([t('studio.useIt.before.key'), <code className={VALUE}>{setLine(shell, CODE_VARIABLES.key)}</code>])
  if (code.listens) rows.push([t('studio.useIt.before.secret'), <><code className={VALUE}>{setLine(shell, CODE_VARIABLES.secret)}</code> {t('studio.useIt.before.secret.where')}</>])
  if (code.ownFiles.length > 0) rows.push([t('studio.useIt.before.files'), <><code className={VALUE}>{code.ownFiles.join(', ')}</code> {t('studio.useIt.before.files.why')}</>])
  if (language === 'csharp') rows.push([t('studio.useIt.before.project'), <code className={VALUE}>{projectLine(code.listens)}</code>])
  if (code.file !== null) rows.push([t('studio.useIt.before.save'), <code className={VALUE}>{code.file}</code>])
  if (language !== 'curl') rows.push([t('studio.useIt.before.run'), <code className={VALUE}>{runLine(language, code.file!)}</code>])
  if (code.listens) rows.push([t('studio.useIt.before.listens'), t('studio.useIt.before.listens.how', { address: hook })])
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2 border-t border-border pt-3">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h3 id={id} className="text-label font-semibold">{t('studio.useIt.before')}</h3>
        <fieldset className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-label-sm">
          <legend className="sr-only">{t('studio.useIt.shell')}</legend>
          {SHELLS.map((one) => <label key={one} className="inline-flex min-h-6 items-center gap-1.5 pointer-coarse:min-h-11"><input type="radio" name={`${id}-shell`} checked={shell === one} onChange={() => onShell(one)} className="size-4 shrink-0" data-use-it-shell={one} />{t(one === 'sh' ? 'studio.useIt.shell.sh' : 'studio.useIt.shell.powershell')}</label>)}
        </fieldset>
      </div>
      <dl className="grid min-w-0 gap-x-4 gap-y-1 text-label-sm sm:grid-cols-[max-content_minmax(0,1fr)]">
        {rows.map(([name, value]) => <div key={name} className="contents"><dt className="text-secondary">{name}</dt><dd className="min-w-0 wrap-anywhere">{value}</dd></div>)}
      </dl>
    </section>
  )
}

const RIGHTS = {
  start: 'studio.useIt.right.start', files: 'studio.useIt.right.files', ask: 'studio.useIt.right.ask', answer: 'studio.useIt.right.answer', talk: 'studio.useIt.right.talk', tool: 'studio.useIt.right.tool',
} as const satisfies Record<CodeRight, string>
function KeyAndTry({ needs, facts, page }: { needs: readonly CodeRight[]; facts: CodeFacts; page: string | null }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <section aria-labelledby={id} className={CARD} data-use-it-key="">
      <h2 id={id} className={SECTION_TITLE}>{t('studio.useIt.key')}</h2>
      <p className="text-label-sm">{t('studio.useIt.key.with')}</p>
      <ul role="list" className="flex min-w-0 flex-wrap gap-1.5">
        {[t('studio.useIt.key.area', { area: facts.area }), ...needs.map((right) => t(RIGHTS[right], { title: written(facts.title) }))].map((words) => <li key={words} dir="auto" className="rounded-full bg-accent-tint px-2.5 py-0.5 text-label-sm font-medium text-accent wrap-anywhere">{words}</li>)}
      </ul>
      <p className="text-label-sm text-secondary">{t('studio.useIt.key.where')}</p>
      <ToConsole page={page} isMain />
      <p className="text-label-sm text-secondary">{t('studio.useIt.key.once')}</p>
    </section>
  )
}

/** What a program of another platform is told about it. */
function Settings({ facts }: { facts: CodeFacts }) {
  const { t } = useTranslation()
  const id = useId()
  const text = useMemo(() => JSON.stringify(settingsOf(facts), null, 2), [facts])
  return (
    <section aria-labelledby={id} className={CARD}>
      <h2 id={id} className={SECTION_TITLE}>{t('studio.useIt.settings')}</h2>
      <pre dir="ltr" tabIndex={0} role="region" aria-labelledby={id} className={`${CODE} max-h-72 whitespace-pre-wrap wrap-anywhere`} data-use-it-settings=""><code>{text}</code></pre>
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <SecondaryButton onClick={() => saveAs(new Blob([`${text}\n`], { type: 'application/json' }), `${facts.name}.json`)} className="min-h-9 gap-1.5"><Download aria-hidden="true" className="size-4 shrink-0" />{t('studio.useIt.settings.save')}</SecondaryButton>
        <span className="text-label-sm text-secondary">{t('studio.useIt.settings.for')}</span>
      </div>
    </section>
  )
}

interface Typed {
  input?: InputDraft
  answer?: InputDraft
  text?: string
  reply?: string
  hook?: string
}
type Read = ReturnType<typeof readInput>
interface Own {
  typed: Typed
  change(more: Typed): void
  read: { input: Read | null; answer: Read | null }
  wish: Partial<CodeWish>
}
const NONE: ObjectData = { type: 'object', properties: {} }
const orNull = (schema: ObjectData | undefined): ObjectData | null => {
  const left = withoutFiles(schema ?? NONE)
  return Object.keys(left.properties).length > 0 ? left : null
}
const formsOf = ({ input, question }: Pick<CodeFacts, 'input' | 'question'>, way: Chosen['way']): Record<'input' | 'answer', ObjectData | null> => ({ input: orNull(input ?? undefined), answer: way === 'answer' ? orNull(question?.form) : null })

/** What somebody has typed in the place of the made-up values, and what the example gets of it. A value that does not fit its field is told there, and the made-up ones stand in the example until all of them fit. */
function useOwn(facts: CodeFacts, way: Chosen['way']): Own {
  const [typed, setTyped] = useState<Typed>({})
  const { input, question } = facts
  return useMemo(() => {
    const forms = formsOf({ input, question }, way)
    const readOf = (name: 'input' | 'answer'): Read | null => (forms[name] && typed[name] ? readInput(forms[name], fieldPlaces(forms[name]), typed[name]) : null)
    const read = { input: readOf('input'), answer: readOf('answer') }
    return {
      typed, change: (more) => setTyped((all) => ({ ...all, ...more })), read,
      wish: {
        ...(read.input?.ok && { values: read.input.input }), ...(read.answer?.ok && { answer: read.answer.input }), ...(typed.text !== undefined && { text: typed.text }), ...(typed.reply !== undefined && { reply: typed.reply }),
        ...(way === 'told' && typed.hook !== undefined && { hook: typed.hook }),
      },
    }
  }, [typed, input, question, way])
}

function OwnValues({ own, facts, way }: { own: Own; facts: CodeFacts; way: Chosen['way'] }) {
  const { t } = useTranslation()
  const id = useId()
  const [isOpen, setOpen] = useState(false)
  const { typed, change, read } = own
  const { input, answer } = formsOf(facts, way)
  const said = saidTo(facts, {})
  if (facts.kind !== 'agent' && way !== 'told' && !input && !answer) return null
  const fields = (schema: ObjectData, name: 'input' | 'answer') => {
    const places = fieldPlaces(schema)
    const draft = typed[name] ?? draftOf(schema, places, jsonOf(treeOf(schema).tree, () => ''), 'input.json')
    return <InputForm schema={schema} fields={places} draft={draft} onChange={(draft) => change({ [name]: draft })} read={read[name]} disabled={false} />
  }
  const words = (name: 'text' | 'reply', label: string) => (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={`${id}-${name}`} className={LABEL}>{label}</label>
      <textarea id={`${id}-${name}`} dir="auto" rows={2} maxLength={MOST_LETTERS} value={typed[name] ?? said[name]} onChange={(event) => change({ [name]: event.target.value })} className={`${FIELD} py-1.5`} />
    </div>
  )
  return (
    <div className="flex min-w-0 flex-col items-start gap-3">
      <SecondaryButton aria-expanded={isOpen} aria-controls={isOpen ? `${id}-own` : undefined} onClick={() => setOpen(!isOpen)} data-use-it-own="">{t(isOpen ? 'studio.useIt.own.close' : 'studio.useIt.own')}</SecondaryButton>
      {isOpen && (
        <section id={`${id}-own`} aria-label={t('studio.useIt.own')} className="flex w-full min-w-0 flex-col gap-3 rounded-lg border border-border p-3">
          <p className="text-label-sm text-secondary">{t('studio.useIt.own.what')}</p>
          {facts.kind === 'agent' && words('text', t('studio.useIt.own.text'))}
          {facts.kind === 'agent' && way === 'answer' && words('reply', t('studio.useIt.own.reply'))}
          {input && fields(input, 'input')}
          {answer && <fieldset className="flex min-w-0 flex-col gap-3 border-t border-border pt-3"><legend className="text-label font-semibold">{t('studio.useIt.own.answer')}</legend>{fields(answer, 'answer')}</fieldset>}
          <SaidHere>{(read.input?.ok === false || read.answer?.ok === false) && <p className="text-label-sm text-destructive" data-use-it-not-yet="">{t('studio.useIt.own.notYet')}</p>}</SaidHere>
          {way === 'told' && (
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor={`${id}-hook`} className={LABEL}>{t('studio.useIt.own.hook')}</label>
              <input id={`${id}-hook`} type="url" dir="ltr" autoComplete="off" spellCheck={false} maxLength={2000} enterKeyHint="done" value={typed.hook ?? hookFor(facts)} onChange={(event) => change({ hook: event.target.value })} aria-describedby={`${id}-hosts`} className={`${FIELD} h-9 max-md:h-11`} />
              <p id={`${id}-hosts`} className="text-label-sm text-secondary">{t('studio.useIt.own.hook.hosts')}</p>
            </div>
          )}
        </section>
      )}
    </div>
  )
}
