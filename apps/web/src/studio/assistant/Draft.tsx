/**
 * What the assistant proposes (STU-3), as somebody reads it before they take it: what it is for, what the check still finds, and the changes in
 * words, in the picture and in the files. Nothing of it is in the project before the person takes it.
 */
import { useId, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { CircleCheck, FileCode, Text, Workflow, type LucideIcon } from 'lucide-react'
import type { StudioDraft, StudioDraftCheck, StudioDraftFile } from '@nexgile/platform-client'
import { WAITS_FOR_A_PERSON } from '@nexgile/agent-spec/check'
import { bytesOfWords, isNoText, type PackageFiles, wordsOf } from '@nexgile/agent-spec/files'
import { formatList, formatNumber } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { ShellLink } from '../../shell/ShellLink'
import { FindingLine } from '../canvas/Findings'
import { FORMS, hunksOf, stepTitles, type FilePair, type Form, type Place, type Side } from '../changes/comparison'
import { FileChooser, Lines } from '../changes/InFiles'
import { PictureOfBoth, sideOf, type OneSide } from '../changes/InPicture'
import { Sentences, talkOf } from '../changes/InWords'
import { FOCUS, LINK, Reading } from '../changes/parts'
import { placesOf } from '../changes/places'
import { BothFiles } from '../files/NoText'
import { useApps } from '../project/apps'
import type { Doing } from './assistant-store'
import { assistantProblem } from './words'

/** What the address names inside the draft. */
export type DraftPlace = Omit<Place, 'from' | 'to'>

const VIEWS: Readonly<Record<Form, { label: string; icon: LucideIcon }>> = {
  words: { label: 'studio.changes.form.words', icon: Text },
  picture: { label: 'studio.changes.form.picture', icon: Workflow },
  files: { label: 'studio.changes.form.files', icon: FileCode },
}
const WHAT = { added: 'studio.changes.files.new', changed: 'studio.changes.files.changed', deleted: 'studio.changes.files.deleted' } as const
const PAIR = { added: 'new', changed: 'changed', deleted: 'deleted' } as const satisfies Record<StudioDraftFile['change'], FilePair['what']>

export interface DraftProps {
  draft: StudioDraft
  /** The files of the version that the draft lies on. Null while the page reads them. */
  before: OneSide | null
  place: { form: Form; file: string | null; line: number | null; workflow: string | null; step: string | null; side: Side }
  pathOf(place: DraftPlace): string
  mapPath: string
  /** The assistant still works on it: it can be read and not decided. */
  isWriting: boolean
  doing: Doing | null
  /** Why the last decision was not possible. */
  problem: unknown
  /** `files`: only these. Without them all of it. */
  onTake(files?: string[]): void
  onRefuse(): Promise<unknown>
  /** Puts a sentence into the message box. */
  onAsk(text: string): void
}

const NO_FILES: PackageFiles = new Map()
function layOver(before: PackageFiles, files: readonly StudioDraftFile[]): PackageFiles {
  const after = new Map(before)
  for (const { path, content } of files) {
    if (content === null) after.delete(path)
    else after.set(path, bytesOfWords(content))
  }
  return after
}

/** The entries that wait for their owner are named beside the check. In the picture they would look like mistakes of the draft. */
const withoutWaiting = (side: OneSide): OneSide => ({ ...side, findings: side.findings.filter(({ code }) => !WAITS_FOR_A_PERSON.has(code)) })

/** What is still wrong. It is shown and not folded in: somebody decides about it now. */
function Check({ check, mapPath }: { check: StudioDraftCheck | null; mapPath: string }) {
  const { t } = useTranslation()
  if (!check) return <Notice tone="info">{t('studio.assistant.draft.notChecked')}</Notice>
  const { errors, findings, rest, waiting } = check
  const list = (
    <ul role="list" tabIndex={0} aria-label={t('studio.assistant.draft.findings')} className={`flex max-h-72 min-w-0 flex-col gap-2 overflow-auto rounded-sm text-label-sm ${FOCUS}`} data-draft-findings={findings.length}>
      {findings.map((finding, index) => <li key={index} className="min-w-0"><FindingLine finding={finding} /></li>)}
      {rest > 0 && <li>{t('studio.assistant.draft.moreFindings', { count: rest, number: formatNumber(rest) })}</li>}
    </ul>
  )
  return (
    <div className="flex min-w-0 flex-col gap-2" data-draft-check={errors > 0 ? 'errors' : 'ok'}>
      {errors > 0 ? (
        <div className="flex min-w-0 flex-col gap-2 rounded-lg border border-destructive/40 bg-background p-3">
          <p className="text-label-sm font-medium text-destructive">{t('studio.assistant.draft.errors', { count: errors, number: formatNumber(errors) })}</p>
          {list}
        </div>
      ) : (
        <p className="flex min-w-0 items-start gap-2 text-label-sm"><CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-[color:var(--success-text)]" />{t('studio.assistant.draft.noErrors')}</p>
      )}
      {errors === 0 && findings.length > 0 && <details className="min-w-0 text-label-sm"><summary className={`w-fit cursor-pointer rounded-sm font-medium ${FOCUS}`}>{t('studio.canvas.warnings', { count: findings.length + rest })}</summary><div className="mt-2">{list}</div></details>}
      {waiting.length > 0 && <p className="text-label-sm" data-draft-waiting={waiting.length}>{t('studio.assistant.draft.waiting', { count: waiting.length })} <ShellLink href={mapPath} className={LINK}>{t('studio.project.views.map')}</ShellLink></p>}
    </div>
  )
}

/** A draft that changes what the project's own tests ask for says so before anything else, whatever the assistant wrote about it (#1767). */
function TestsTouched({ tests: { changed, deleted, because }, names, hrefOf }: { tests: StudioDraft['tests']; names: ReadonlyMap<string, string>; hrefOf(file: string): string }) {
  const { t } = useTranslation()
  const count = changed.length + deleted.length
  if (count === 0) return null
  const line = (file: string, words: string) => <li key={file}><ShellLink href={hrefOf(file)} className={LINK} data-draft-test={file}>{t(words, { name: names.get(file) ?? file })}</ShellLink></li>
  return (
    <Notice>
      <p>{t('studio.assistant.draft.tests.title', { count, number: formatNumber(count) })}</p>
      <ul role="list" className="ms-4 list-disc wrap-anywhere" data-draft-tests={count}>
        {deleted.map((file) => line(file, 'studio.assistant.draft.tests.deleted'))}
        {changed.map((file) => line(file, 'studio.assistant.draft.tests.changed'))}
      </ul>
      {because === ''
        ? <p className="mt-1" data-draft-tests-why="">{t('studio.assistant.draft.tests.noReason')}</p>
        : <p className="mt-1 wrap-anywhere" data-draft-tests-why="">{t('studio.assistant.draft.tests.why')} <bdi className="whitespace-pre-wrap">{because}</bdi></p>}
    </Notice>
  )
}

/** "Workflow Refund a customer" by the file, from the sentences about it. */
function namesOf(t: TFunction, draft: StudioDraft): ReadonlyMap<string, string> {
  const names = new Map<string, string>()
  for (const change of draft.comparison?.changes ?? []) if (!names.has(change.file)) names.set(change.file, placesOf(change, t)[0]!)
  return names
}

export function Draft({ draft, before, place, pathOf, mapPath, isWriting, doing, problem, onTake, onRefuse, onAsk }: DraftProps) {
  const { t } = useTranslation()
  const id = useId()
  const { files, conflicts, comparison, summary, version } = draft
  // What the person leaves out: a file that comes with the next round is taken unless they say otherwise
  const [leftOut, setLeftOut] = useState<ReadonlySet<string>>(new Set())
  const [isRefusing, setRefusing] = useState(false)
  const taken = files.filter(({ path }) => !leftOut.has(path)).map(({ path }) => path)
  const isPart = taken.length < files.length
  const names = useMemo(() => namesOf(t, draft), [t, draft])
  const inConflict = [...new Set(conflicts.map(({ file }) => file))]
  const failed = problem === null ? null : assistantProblem(problem)
  const isBusy = doing !== null || isWriting

  const laid = useMemo(() => (before ? layOver(before.files, files) : NO_FILES), [before, files])
  const apps = useApps(laid)
  const sides = useMemo(() => before && { before: withoutWaiting(before), after: withoutWaiting(sideOf(laid, apps)) }, [before, laid, apps])
  const titles = useMemo(() => sides && stepTitles(sides.after.read.package.model), [sides])
  const talk = useMemo(() => talkOf({ versions: [], touched: comparison?.touched ?? [] }, pathOf), [comparison, pathOf])
  const sideNames = useMemo(() => ({ before: t('studio.changes.version', { version }), after: t('studio.assistant.draft.name') }), [t, version])
  const pairs = useMemo(() => files.map(({ path, change }): FilePair => ({ path, what: PAIR[change] })), [files])

  const toFiles = <ShellLink href={pathOf({ form: 'files' })} className={LINK}>{t('studio.changes.note.toFiles')}</ShellLink>
  const shown = (): ReactNode => {
    if (files.length === 0) return null
    if (!sides || !titles) return <Reading text={t('studio.changes.files.reading')} />
    if (place.form === 'files') {
      return (
        <FileChooser files={pairs} file={place.file} pathOf={pathOf}>
          {({ path }) => {
            const [before, after] = [sides.before.files, sides.after.files].map((all) => { const bytes = all.get(path); return bytes && wordsOf(bytes) })
            if (isNoText(before ?? '') || isNoText(after ?? '')) return <BothFiles path={path} before={before} after={after} />
            return <Lines key={path} hunks={hunksOf(before ?? '', after ?? '')} wanted={place.file && place.line ? { side: place.side, line: place.line } : null} name={t('studio.changes.files.linesOf', { file: path })} />
          }}
        </FileChooser>
      )
    }
    if (!comparison) return <p className="text-label" data-too-large="">{t('studio.assistant.draft.tooLarge')} {toFiles}</p>
    if (place.form === 'picture') {
      return (
        <div className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-border min-[50rem]:h-[38rem] min-[50rem]:max-h-[85dvh]">
          <PictureOfBoth sides={sides} changes={comparison.changes} before={version} names={sideNames} talk={talk} titles={titles} place={place} pathOf={pathOf} />
        </div>
      )
    }
    const { changes, form, unreadable, total } = comparison
    const all = total.riskier + total.unclear + total.neutral + total.safer
    // an action that was taken from a ready connection has gaps until somebody fills them, and often the assistant does
    const [broken, repaired] = [true, false].map((isBroken) => unreadable.filter(({ after }) => after === isBroken).map(({ file }) => file)) as [string[], string[]]
    return (
      <div className="flex min-w-0 flex-col gap-5" data-in-words={changes.length}>
        {broken.length > 0 && <Notice>{t('studio.assistant.draft.unreadable', { count: broken.length, files: formatList(broken) })} {toFiles}</Notice>}
        {repaired.length > 0 && <Notice tone="info"><span data-draft-repairs={repaired.length}>{t('studio.assistant.draft.repairs', { count: repaired.length, files: formatList(repaired) })}</span> {toFiles}</Notice>}
        {changes.length < all && <Notice tone="info">{t('studio.changes.note.first', { shown: formatNumber(changes.length), all: formatNumber(all) })}</Notice>}
        {changes.length === 0 && form.length > 0 && <p className="text-label">{t('studio.assistant.draft.sameMeaning')}</p>}
        <Sentences of={comparison} talk={talk} titles={titles} />
      </div>
    )
  }

  return (
    <div className="flex w-full max-w-full min-w-0 flex-col gap-4" data-assistant-draft={draft.revision} data-draft-files={files.length}>
      <header className="flex min-w-0 flex-col gap-1">
        <h2 id={id} className="text-label-lg font-semibold">{t('studio.assistant.draft.title')}</h2>
        <p className="text-label-sm text-secondary">{t('studio.assistant.draft.about', { version })}</p>
        {summary && <p dir="auto" className="text-label whitespace-pre-wrap wrap-anywhere" data-draft-summary="">{summary}</p>}
      </header>
      {inConflict.length > 0 && (
        <Notice>
          <p>{t('studio.assistant.draft.conflicts', { count: inConflict.length })}</p>
          <ul role="list" className="ms-4 list-disc" data-draft-conflicts={inConflict.length}>{inConflict.map((file) => <li key={file} dir="ltr" className="font-mono wrap-anywhere">{file}</li>)}</ul>
          <SecondaryButton className="mt-2" disabled={isBusy} onClick={() => onAsk(t('studio.assistant.draft.writeAgainText', { files: formatList(inConflict) }))} data-draft-write-again="">{t('studio.assistant.draft.writeAgain')}</SecondaryButton>
        </Notice>
      )}
      <TestsTouched tests={draft.tests} names={names} hrefOf={(file) => pathOf({ form: 'files', file })} />
      {files.length > 0 && <Check check={draft.check} mapPath={mapPath} />}

      <section aria-label={t('studio.assistant.draft.decide')} className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-raised p-3">
        {failed && !failed.silent && <RequestError problem={failed} />}
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {files.length > 0 && (
            <PrimaryButton
              disabled={isBusy || taken.length === 0}
              // Those in conflict cannot be taken, so then the others are named
              onClick={() => (isPart || inConflict.length > 0 ? onTake(taken) : onTake())}
              aria-describedby={isWriting ? `${id}-writing` : undefined}
              data-draft-take={taken.length}
            >
              {doing === 'take' ? t('studio.assistant.draft.taking') : isPart ? t('studio.assistant.draft.takeSome', { count: taken.length, all: files.length }) : t('studio.assistant.draft.take')}
            </PrimaryButton>
          )}
          <SecondaryButton disabled={isBusy} onClick={() => setRefusing(true)} aria-describedby={isWriting ? `${id}-writing` : undefined} data-draft-refuse="">{t('studio.assistant.draft.refuse')}</SecondaryButton>
          <p id={`${id}-writing`} role="status" className="min-w-0 text-label-sm text-secondary">{isWriting ? t('studio.assistant.draft.writing') : ''}</p>
        </div>
        {files.length > 1 && (
          <details className="min-w-0 text-label-sm" data-draft-choice="">
            <summary className={`w-fit cursor-pointer rounded-sm font-medium ${FOCUS}`}>{t('studio.assistant.draft.choose', { count: files.length })}</summary>
            <p className="mt-1 text-secondary">{t('studio.assistant.draft.chooseAbout')}</p>
            <fieldset disabled={doing !== null} className="mt-2 flex min-w-0 flex-col gap-2">
              <legend className="sr-only">{t('studio.assistant.draft.choose', { count: files.length })}</legend>
              {files.map(({ path, change }) => (
                <label key={path} className="flex min-w-0 items-start gap-2">
                  <input
                    type="checkbox"
                    checked={!leftOut.has(path)}
                    onChange={({ target: { checked } }) => setLeftOut((last) => checked ? new Set([...last].filter((one) => one !== path)) : new Set([...last, path]))}
                    className={`mt-0.5 size-4 shrink-0 accent-[var(--color-accent)] ${FOCUS}`}
                    data-draft-file={path}
                  />
                  <span className="min-w-0">
                    {names.has(path) && <bdi className="block wrap-anywhere">{names.get(path)}</bdi>}
                    <span className="block text-secondary wrap-anywhere"><bdi dir="ltr" className="font-mono text-[0.75rem]">{path}</bdi> · {t(WHAT[change])}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          </details>
        )}
      </section>

      {files.length > 0 && (
        <>
          <nav aria-label={t('studio.assistant.draft.views')} className="flex min-w-0 flex-wrap gap-1">
            {FORMS.map((name) => {
              const { label, icon: Icon } = VIEWS[name]
              return (
                <ShellLink key={name} href={pathOf({ form: name })} aria-current={name === place.form ? 'page' : undefined} className={`inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-label-sm font-medium hover:bg-fill-hover ${name === place.form ? 'bg-fill-selected' : ''}`} data-draft-view={name}>
                  <Icon aria-hidden="true" className="size-4" />{t(label)}
                </ShellLink>
              )
            })}
          </nav>
          {shown()}
        </>
      )}
      {isRefusing && (
        <ConfirmDialog
          name="refuse-draft"
          danger
          title={t('studio.assistant.draft.refuseTitle')}
          description={<p>{t('studio.assistant.draft.refuseText')}</p>}
          confirmLabel={t('studio.assistant.draft.refuse')}
          busyLabel={t('studio.assistant.draft.refusing')}
          onClose={() => setRefusing(false)}
          onConfirm={async () => {
            await onRefuse()
            setRefusing(false)
          }}
        />
      )}
    </div>
  )
}
