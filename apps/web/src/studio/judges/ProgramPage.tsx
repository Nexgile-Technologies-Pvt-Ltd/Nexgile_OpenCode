/**
 * The page of a judge that is a program (EVA-5, docs/agents/judges.md#a-program-of-your-own): one of six beginnings, the program, its own values, and beside it what it says to the last tests, where
 * it judges, and how it gets into the library. Both are files of the project, so saving makes a version of it. What nobody has saved stays in the tab.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Check, Minus } from 'lucide-react'
import type { Finding } from '@nexgile/agent-spec/check'
import { startOf } from '@nexgile/agent-spec/cut'
import type { PackageFiles, PackageModel } from '@nexgile/agent-spec/files'
import { BEGINNINGS, type BeginningId } from '@nexgile/agent-spec/judges'
import { SCRIPT_LANGUAGES, type JudgeValue, type ScriptLanguage } from '@nexgile/agent-spec/schema'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_PROJECT_LIMITS, type StudioJudge, type StudioJudgeInfo, type StudioProject, type StudioProjectJudge } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { navigateShell } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { placesOf } from '../changes/both'
import { LINK } from '../changes/parts'
import { textOf } from '../code/code-store'
import type { EditorHandle } from '../code/Editor'
import { FoundInFile, OneFile } from '../code/OneFile'
import { useCheck } from '../code/use-check'
import { useHints } from '../code/use-hints'
import { useGroupsOn } from '../gaps'
import type { StudioClient } from '../home-store'
import { SUMMARY } from '../layout'
import { useOnce } from '../once'
import { useStep } from '../release/parts'
import { useIsApart } from '../units/Belongs'
import { isGroup, isTyped, keepUnsent, unsentOf } from '../unsent'
import { problemsOf, realWorkOf, type Draft } from './fields'
import { IntoLibrary } from './IntoLibrary'
import { JudgeForm } from './JudgeForm'
import { isJudgeDraft } from './kept-draft'
import { BADGE, Card, Chips, FIELD, Refused, Segments } from './parts'
import {
  aboutAgent, begin, BEGINNING_WORDS, beginningOf, filesWith, inLanguage, isProgram, isSameProgram, judgePath, newName, programIn, scriptPath, textNow, whole, withText, withValue, type CodeDraft, type Program,
} from './program-draft'
import { ProgramValues } from './ProgramValues'
import { TryProgram } from './TryProgram'
import { judgesProblem, testsWords, type JudgesProblem } from './words'

export interface ProgramPageProps {
  client: StudioClient
  org: { orgId: string }
  project: Pick<StudioProject, 'id' | 'unit'>
  version: number
  files: PackageFiles
  model: PackageModel
  findings: readonly Finding[]
  /** The name of its file. Null: a new one. */
  name: string | null
  /** What the project has of it. */
  own: StudioProjectJudge | undefined
  library: readonly StudioJudgeInfo[]
  /** The names that a new one cannot have. */
  taken: ReadonlySet<string>
  mayEdit: boolean
  heading: RefObject<HTMLHeadingElement>
  backHref: string
  hrefOfJudge(id: string): string
  hrefOfTry(id: string): string
  onMove(): void
  onReload(): Promise<void>
  /** It is saved, and the page of the project is the newest one. */
  onSaved(name: string, title: string, isNew: boolean): void
  onProposed(judge: StudioJudge): Promise<void>
}

/** What a page keeps in the tab. `was`: the two files of the project that it began with, so that nobody writes over what somebody else saved meanwhile. */
interface Kept {
  program: Program
  was: { judge: string | null; code: string | null }
}
const isTextOrNull = (value: unknown): value is string | null => value === null || typeof value === 'string'
const isKept = (kept: unknown): kept is Kept =>
  isGroup(kept) && isGroup(kept.program) && isGroup(kept.was) && isTextOrNull(kept.was.judge) && isTextOrNull(kept.was.code) && isTyped(kept.program.texts) && isJudgeDraft(kept.program.draft) && isProgram(kept.program.draft)
export const placeOfProgram = (projectId: string, name: string | null): string => `judge.program.${projectId}.${name ?? 'new'}`
export const hasUnsavedProgram = (projectId: string, name: string): boolean => unsentOf(placeOfProgram(projectId, name), isKept) !== null

const NOTHING_REFUSED: ReadonlyMap<string, string> = new Map()
const NO_ROLES: readonly string[] = []
const NO_VALUES = {}
/** Somebody else was faster in these files. The page has their files a moment later, and asks then which words stay. */
const saveProblem: typeof judgesProblem = (t, error): JudgesProblem => (placesOf(error) ? { key: 'studio.judges.program.moved', isRefusal: true } : judgesProblem(t, error))

export function ProgramPage(props: ProgramPageProps) {
  const { client, org: { orgId }, project, version, files, model, findings, name, own, library, taken, mayEdit, heading, backHref, hrefOfJudge, hrefOfTry, onMove, onReload, onSaved, onProposed } = props
  const { t } = useTranslation()
  const id = useId()
  const params = useMemo(() => ({ orgId, projectId: project.id }), [orgId, project.id])
  const isApart = useIsApart(client, project.unit)
  const place = placeOfProgram(project.id, name)
  const agents = useMemo(() => Object.values(model.agents), [model])
  const [agent, setAgent] = useState<string | null>(agents[0]?.id ?? null)
  const about = useMemo(() => aboutAgent(model, agent), [model, agent])

  const saved = useMemo(() => (name === null ? null : programIn(files, model, name)), [files, model, name])
  const was = useMemo((): Kept['was'] => ({ judge: (name !== null && textOf(files, judgePath(name))) || null, code: (saved && textOf(files, scriptPath(saved.draft))) || null }), [files, name, saved])
  const [kept, setKept] = useState<Kept | null>(() => unsentOf(place, isKept))
  /** What the page holds now, also before it is drawn: the editor tells what was typed when somebody presses a button. */
  const latest = useRef(kept)
  const keep = useCallback((next: Kept | null) => {
    latest.current = next
    setKept(next)
    keepUnsent(place, next)
  }, [place])
  // a new one begins with the first of the six
  const first = useMemo(() => saved ?? begin(BEGINNINGS[0], 'python', about), [saved, about])
  const program = kept?.program ?? first
  const isChanged = kept !== null && (saved === null || !isSameProgram(kept.program, saved))
  const isNew = name === null
  const { draft } = program
  const text = textNow(program)
  const put = (next: Program) => {
    // what is the same again as in the project is nothing to save
    keep(saved !== null && isSameProgram(next, saved) ? null : { program: next, was: latest.current?.was ?? was })
  }
  const now = (): Program => latest.current?.program ?? first
  const putDraft = (next: Draft) => { if (isProgram(next)) put({ ...now(), draft: next }) }

  const [isSent, setSent] = useState(false)
  const [isOpen, setOpen] = useState(false)
  const [isWanted, setWanted] = useState(true)
  const [asked, setAsked] = useState<BeginningId | null>(null)
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, saveProblem)
  const isLocked = !mayEdit || busy !== null
  // somebody saved another one, or took it away, since these words were begun
  const isMoved = isChanged && busy === null && (kept.was.judge !== was.judge || kept.was.code !== was.code)
  const isGone = isMoved && was.judge === null

  // ── the program ──
  /** A new one is called after its title when it is saved. Until then its file keeps one name, whatever somebody types as the title. */
  const [firstName, setFirstName] = useState(() => newName(draft.title, taken))
  const nameNow = name ?? firstName
  const made = useMemo(() => filesWith(files, nameNow, program, isNew && isWanted ? true : undefined), [files, nameNow, program, isNew, isWanted])
  const file = scriptPath(made.draft)
  const { checked } = useCheck(made.files, findings)
  const found = useMemo(() => ({ text: textOf(checked.files, file) ?? '', found: checked.findings.filter((one) => one.file === file) }), [checked, file])
  const inJudge = useMemo(() => checked.findings.filter((one) => one.file === judgePath(nameNow)), [checked, nameNow])
  const hints = useHints(made.files, file, useGroupsOn(orgId))
  const editor = useRef<EditorHandle>(null)
  const goTo = (line: number) => {
    editor.current?.goTo(line)
    editor.current?.focus()
  }
  const beginning = beginningOf(program, about)
  const take = (one: BeginningId) => {
    const next = begin(one, draft.code.language, about)
    if (isNew) setFirstName(newName(next.draft.title, taken))
    put(next)
  }
  /** An own text is not lost by a press. */
  const isOwnText = beginning === null && text.trim() !== ''

  // ── saving ──
  const problems = useMemo(() => problemsOf(whole(program)), [program])
  /** What stands on the page now. Null: something in the form is wrong, and it says what. */
  const checkedNow = (): Program | null => {
    editor.current?.flush()
    const one = now()
    const wrong = [...problemsOf(whole(one)).keys()]
    setSent(wrong.length > 0)
    // the fields of the form are closed most of the time
    if (wrong.some((path) => !path.startsWith('code.values'))) setOpen(true)
    return wrong.length === 0 ? one : null
  }
  const problemAt = (path: string): string | undefined => {
    const one = isSent ? [...problems].find(([at]) => at === path || at.startsWith(`${path}.`))?.[1] : undefined
    return one && ('key' in one ? t(one.key) : one.text)
  }
  const save = () => {
    const one = busy === null ? checkedNow() : null
    if (one === null) return
    const { title } = whole(one)
    const to = name ?? newName(title, taken)
    const { changed, deleted } = filesWith(files, to, one, isNew && isWanted ? true : undefined)
    void run('save', async () => {
      if (changed.length > 0 || deleted.length > 0) {
        const body = { base: version, message: startOf(t(isNew ? 'studio.judges.program.message.new' : 'studio.judges.program.message.changed', { title }), STUDIO_PROJECT_LIMITS.message), files: changed, deleted }
        try {
          await once(body, (idempotencyKey) => client.call('studio.versions.save', { params, body }, { idempotencyKey }))
        } catch (caught) {
          // somebody else was faster in these files: the page shows it, and the words stay
          if (placesOf(caught)) await onReload().catch(() => undefined)
          throw caught
        }
        await onReload()
      }
      keep(null)
      setSent(false)
      onSaved(to, title, isNew)
    })
  }
  const title = written(draft.title.trim() === '' ? t('studio.judges.program.untitled') : draft.title)
  const info = library.find((one) => one.id === own?.of?.id)
  const work = realWorkOf(draft)
  return (
    <div className="flex min-w-0 flex-col gap-4" data-program-page={name ?? 'new'} data-program-state={isChanged ? 'unsaved' : 'saved'}>
      <p><ShellLink href={backHref} onClick={onMove} className={`${LINK} inline-flex items-center gap-1.5 rounded-lg py-1`} data-all-judges=""><ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />{t('studio.judges.all')}</ShellLink></p>
      <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1.62fr)_minmax(0,1fr)]">
        <Card
          name="program" title={title} heading={heading}
          aside={
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className={`${BADGE} bg-accent-tint text-accent`}>{t('studio.judges.program.chip')}</span>
              <Segments<ScriptLanguage>
                name="language" label={t('studio.judges.program.language')} value={draft.code.language} disabled={isLocked} onChange={(language) => put(inLanguage(now(), language, about))}
                options={SCRIPT_LANGUAGES.map((one) => [one, t(`studio.form.choice.language_${one}`)])}
              />
            </div>
          }
        >
          {mayEdit && (
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
              <span className="text-label-sm text-secondary">{t('studio.judges.program.beginWith')}</span>
              <Chips<BeginningId | ''>
                name="beginnings" label={t('studio.judges.program.beginWith')} value={beginning ?? ''} options={BEGINNINGS.map((one) => [one, t(BEGINNING_WORDS[one])])}
                onChange={(one) => { if (one === '' || busy !== null) return; if (isOwnText) setAsked(one); else take(one) }}
              />
              {agents.length > 1 && (
                <label className="flex min-w-0 max-w-full items-center gap-2 text-label-sm text-secondary">
                  {t('studio.judges.program.forAgent')}
                  <select
                    value={agent ?? ''} disabled={busy !== null} className={`${FIELD} h-9 min-w-0 max-w-64 truncate`} data-beginning-agent=""
                    onChange={(event) => {
                      setAgent(event.target.value)
                      // one that nobody has changed goes along with the agent
                      if (beginning !== null) put(begin(beginning, draft.code.language, aboutAgent(model, event.target.value)))
                    }}
                  >
                    {agents.map((one) => <option key={one.id} value={one.id}>{written(one.title)}</option>)}
                  </select>
                </label>
              )}
            </div>
          )}
          <div className="flex min-w-0 flex-col gap-2">
            <div className="flex h-96 min-w-0 flex-col overflow-hidden rounded-md border border-[color:var(--border-control)] focus-within:outline-2 focus-within:-outline-offset-1 focus-within:outline-focus">
              <OneFile key={file} ref={editor} file={file} text={text} isLocked={isLocked} findings={found} hints={hints} onText={(next) => { if (next !== textNow(now())) put(withText(now(), next)) }} />
            </div>
            <FoundInFile findings={found.found} onLine={goTo} />
          </div>
          <ProgramValues
            code={draft.code} text={text} disabled={isLocked} problemAt={problemAt}
            onChange={(value: string, next: JudgeValue | undefined) => put(withValue(now(), value, next))}
          />
          <details open={isOpen} onToggle={(event) => setOpen(event.currentTarget.open)} className="min-w-0" data-program-more="">
            <summary className={SUMMARY}>{t('studio.judges.program.more')}</summary>
            <div className="mt-3">
              <JudgeForm draft={draft} onChange={putDraft} isSent={isSent && isOpen} refused={NOTHING_REFUSED} disabled={isLocked} roles={NO_ROLES} />
            </div>
          </details>
          {inJudge.length > 0 && <FoundHere findings={inJudge} />}
          {isMoved && (
            <Notice>
              <p data-program-moved={isGone ? 'gone' : 'changed'}>{t(isGone ? 'studio.judges.program.gone' : 'studio.judges.program.moved')}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <SecondaryButton type="button" onClick={() => keep({ program: now(), was })} data-stale="mine">{t('studio.judges.staleMine')}</SecondaryButton>
                <SecondaryButton type="button" onClick={() => { keep(null); setSent(false); if (isGone) navigateShell(backHref, { replace: true }) }} data-stale="theirs">{t('studio.judges.staleTheirs')}</SecondaryButton>
              </div>
            </Notice>
          )}
          {!isMoved && <Refused error={error} problemOf={saveProblem} />}
          {mayEdit && isNew && (
            <label className="flex min-h-8 min-w-0 items-center gap-2 text-label-sm">
              <input type="checkbox" checked={isWanted} disabled={busy !== null} onChange={(event) => setWanted(event.target.checked)} className="size-4 shrink-0 accent-[var(--accent-solid)]" data-judge-wanted="" />
              <span className="min-w-0 wrap-anywhere">{t('studio.judges.program.everyTest')}</span>
            </label>
          )}
          {mayEdit && (isNew || isChanged) && !isMoved && (
            <div className="flex flex-wrap items-center gap-2" data-program-save="">
              <PrimaryButton onClick={save} disabled={busy !== null} data-save-judge="">{t(busy ? 'studio.judges.saving' : 'studio.judges.program.save')}</PrimaryButton>
              {isChanged && <SecondaryButton onClick={() => { keep(null); setSent(false) }} disabled={busy !== null} data-take-back="">{t('studio.judges.takeBack')}</SecondaryButton>}
            </div>
          )}
          {!mayEdit && <p className="text-label-sm text-secondary">{t('studio.judges.list.mayNot')}</p>}
        </Card>
        <div className="flex min-w-0 flex-col gap-4">
          <TryProgram
            client={client} params={params} version={version} name={nameNow} place={`${place}.try`} program={program} mayEdit={mayEdit} isApart={isApart} hrefOfTry={hrefOfTry} programNow={checkedNow} onLine={goTo}
          />
          <Card name="where" title={t('studio.judges.program.where.title')}>
            <ul role="list" className="flex min-w-0 flex-wrap gap-2" data-where-it-judges="">
              <Place isOn={isNew ? isWanted : (own?.isOn ?? false) || (own?.tests ?? 0) > 0}>{t('studio.judges.program.where.tests')}</Place>
              <Place isOn>{t('studio.judges.program.where.tries')}</Place>
              <Place isOn={work.length > 0}>{t('studio.judges.program.where.sample')}</Place>
              <Place isOn={work.length > 0}>{t('studio.judges.program.where.rounds')}</Place>
            </ul>
            {own && <p className="text-label-sm" data-program-tests={own.tests}>{testsWords(t, own)}</p>}
            {work.length > 0 && <p className="text-label-sm">{t('studio.judges.program.where.work', { work: formatList(work.map((one) => t(`studio.judges.realWork.${one}`))) })}</p>}
            <p className="text-label-sm text-secondary">{t('studio.judges.program.where.noBox')}</p>
          </Card>
          <IntoLibrary client={client} params={params} version={version} own={own} info={info} values={saved?.draft.code.values ?? NO_VALUES} isUnsaved={isChanged} mayEdit={mayEdit} hrefOf={hrefOfJudge} onMove={onMove} onProposed={onProposed} />
        </div>
      </div>
      {asked !== null && (
        <ConfirmDialog
          name="begin-again" title={t('studio.judges.program.ask.title', { beginning: t(BEGINNING_WORDS[asked]) })} description={<p>{t('studio.judges.program.ask.about')}</p>}
          confirmLabel={t('studio.judges.program.ask.yes')} busyLabel={t('studio.judges.saving')} onClose={() => setAsked(null)}
          onConfirm={() => {
            take(asked)
            setAsked(null)
            return Promise.resolve()
          }}
        />
      )}
    </div>
  )
}

function Place({ isOn, children }: { isOn: boolean; children: ReactNode }) {
  const { t } = useTranslation()
  return (
    <li className={`${BADGE} gap-1 ${isOn ? 'bg-accent-tint text-accent' : 'bg-sunken text-secondary'}`} data-place-on={isOn}>
      {isOn ? <Check aria-hidden="true" className="size-3.5" /> : <Minus aria-hidden="true" className="size-3.5" />}
      {children}<span className="sr-only">{t(isOn ? 'studio.changes.value.yes' : 'studio.changes.value.no')}</span>
    </li>
  )
}

/** What the check says about the file of the judge: its fields stand on this page, and no line of it does. */
function FoundHere({ findings }: { findings: readonly Finding[] }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-1.5 text-label-sm" data-judge-findings={findings.length}>
      <p id={id} className="font-medium">{t('studio.script.found', { count: findings.length })}</p>
      <ul role="list" aria-labelledby={id} className="flex min-w-0 flex-col gap-1.5">
        {findings.map(({ code, message, fix, severity }, index) => <li key={index} className="min-w-0 wrap-anywhere" data-finding={code}><span className={severity === 'error' ? 'text-destructive' : ''}>{message}</span>{fix && <span className="text-secondary"> {fix}</span>}</li>)}
      </ul>
    </div>
  )
}
