/**
 * **From a Word file** in the Comments panel (SGN-3.3): a person picks the file that came back, sees what is in it and
 * where that is in the document now, ticks what they want, and only then is something written.
 *
 * What the file is (of another document, of a much older version, changed without tracking) is said before the list.
 * What cannot be placed for sure is not ticked, and shows the text that is there now.
 */
import { useId, useRef, useState, type ChangeEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { RETURNED_FILE_LIMITS, type PlatformClient, type ReturnedDocument, type ReturnedFileAnswer, type ReturnedItem } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { apart } from '../../shell/display'
import { SpecsProblemNotice } from '../components/parts'
import type { SpecsProblem } from '../specs-errors'
import { addBatch, batchesOf, choiceOf, FAILURE_KEYS, firstChoice, kindKey, outcomeOf, readReturnedFile, refusedReturnedFile, returnedProblem, type Batch, type Outcome } from './returned-model'
import { shortText } from '../../short-text'

type Client = Pick<PlatformClient, 'call'>
type Translate = ReturnType<typeof useTranslation>['t']

const SHOWN_CHARS = 1000
const shown = (text: string) => shortText(text, SHOWN_CHARS)

const writtenBy = (by: { author: string; at: string | null }, t: Translate): string =>
  [by.author ? apart(by.author) : t('specs.docFiles.returned.noName'), by.at ? formatDateTime(by.at, { timeZone: 'UTC' }) : ''].filter(Boolean).join(' · ')

/** The words an item is on, or takes out and adds. */
function Words({ item }: { item: ReturnedItem }) {
  const { t } = useTranslation()
  const words = 'whitespace-pre-line break-words'
  if (item.kind === 'comment' || item.kind === 'answer') {
    return (
      <>
        {item.words && <blockquote className={`border-s-2 border-border ps-2 text-foreground/70 ${words}`} dir="auto">{shown(item.words)}</blockquote>}
        <p className={words} dir="auto">{shown(item.text)}</p>
        {item.answers.map((a) => (
          <p key={a.key} className={`ms-3 ${words}`} dir="auto">
            <span className="text-foreground/70">{writtenBy(a, t)}: </span>
            {shown(a.text)}
          </p>
        ))}
      </>
    )
  }
  if (item.paragraph === 'split' || item.paragraph === 'joined') {
    return (
      <>
        {item.text && <p className={words} dir="auto"><ins className="decoration-accent">{shown(item.text)}</ins></p>}
        <p className={words}>{t(item.paragraph === 'split' ? 'specs.docFiles.returned.paragraph.split' : 'specs.docFiles.returned.paragraph.joined', { words: shown(item.words) })}</p>
      </>
    )
  }
  if (item.paragraph === 'picture' && !item.words && !item.text) return <p className={words}>{t(item.kind === 'delete' ? 'specs.docFiles.returned.paragraph.noPicture' : 'specs.docFiles.returned.paragraph.picture')}</p>
  return (
    <p className={words} dir="auto">
      {item.words && <del className="text-foreground/70">{shown(item.words)}</del>}
      {item.words && item.text && ' '}
      {item.text && <ins className="decoration-accent">{shown(item.text)}</ins>}
    </p>
  )
}

/** What a person should know of the item's place; nothing where it is found and nothing changed. */
function placeSentence(item: ReturnedItem, t: Translate): string | null {
  if (item.kind === 'answer') return t('specs.docFiles.returned.place.answer')
  const change = item.kind !== 'comment'
  const as = change && item.as === 'comment' ? ` ${t('specs.docFiles.returned.place.asComment')}` : ''
  if (item.inSuggestion && item.place !== 'gone') return t('specs.docFiles.returned.place.inSuggestion', { text: shown(item.inSuggestion) })
  if (item.place === 'gone' && (item.words || change)) return t('specs.docFiles.returned.place.gone')
  if (!item.anchor) return t('specs.docFiles.returned.place.whole')
  if (item.place === 'unsure') return `${t(item.now ? 'specs.docFiles.returned.place.unsureNow' : 'specs.docFiles.returned.place.unsure', { text: shown(item.now ?? '') })}${as}`
  return as.trim() || null
}

function ItemRow({ item, checked, disabled, onChange }: { item: ReturnedItem; checked: boolean; disabled: boolean; onChange(on: boolean): void }) {
  const { t } = useTranslation()
  const id = useId()
  const place = placeSentence(item, t)
  return (
    <li className="flex items-start gap-2 py-2" data-returned-item={item.kind} data-returned-place={item.place} data-returned-as={item.as}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        aria-labelledby={`${id}-by`}
        aria-describedby={`${id}-words${place ? ` ${id}-place` : ''}`}
        className="mt-0.5 size-4 shrink-0 accent-accent-solid"
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p id={`${id}-by`} className="min-w-0 break-words">
          <span className="font-medium">{t(kindKey(item))}</span> {writtenBy(item, t)}
          {item.resolved && ` · ${t('specs.docFiles.returned.resolved')}`}
        </p>
        <div id={`${id}-words`} className="flex min-w-0 flex-col gap-1">
          <Words item={item} />
        </div>
        {place && (
          <p id={`${id}-place`} className="whitespace-pre-line break-words text-foreground/70" data-returned-place-text="">
            {place}
          </p>
        )}
      </div>
    </li>
  )
}

/** What to know of a file before its list. */
export function ReturnedNotices({ answer }: { answer: ReturnedFileAnswer }) {
  const { t } = useTranslation()
  const { documents, madeFrom, hidden } = answer
  const several = documents.length > 1
  const first = documents[0]
  const said: { key: string; text: string; warning?: boolean }[] = []
  if (madeFrom === 'other') said.push({ key: 'other', warning: true, text: first ? t('specs.docFiles.returned.notice.other', { title: first.title }) : t('specs.docFiles.returned.notice.otherHidden') })
  if (madeFrom === 'unknown' && first) said.push({ key: 'unknown', warning: true, text: t('specs.docFiles.returned.notice.unknown', { count: first.blocks, changed: first.changedBlocks }) })
  if (madeFrom !== 'unknown') {
    for (const d of documents) {
      if (d.changedBlocks === 0) continue
      const values = { revision: d.revision, current: d.currentRevision, changed: d.changedBlocks, count: d.blocks }
      const text = t(d.muchOlder ? 'specs.docFiles.returned.notice.muchOlder' : 'specs.docFiles.returned.notice.older', values)
      said.push({ key: `older-${d.documentId}`, warning: d.muchOlder, text: several ? `${d.title}: ${text}` : text })
    }
  }
  const untracked = documents.reduce((n, d) => n + d.untracked, 0)
  if (untracked > 0) said.push({ key: 'untracked', text: t('specs.docFiles.returned.notice.untracked', { count: untracked }) })
  if (hidden > 0) said.push({ key: 'hidden', text: t('specs.docFiles.returned.notice.hidden', { count: hidden }) })
  const already = documents.reduce((n, d) => n + d.already, 0)
  if (already > 0) said.push({ key: 'already', text: t('specs.docFiles.returned.notice.already', { count: already }) })
  if (answer.formatting) said.push({ key: 'formatting', text: t('specs.docFiles.returned.notice.formatting') })
  if (said.length === 0) return null
  return (
    <div className="flex flex-col gap-2" data-returned-notices="">
      {said.map(({ key, text, warning }) => (
        <div key={key} data-returned-notice={key.split('-')[0]}>
          {warning ? <Notice>{text}</Notice> : <p className="text-label-sm text-foreground/70">{text}</p>}
        </div>
      ))}
    </div>
  )
}

export interface ReturnedListProps {
  answer: ReturnedFileAnswer
  chosen: ReadonlySet<string>
  disabled: boolean
  onChoose(choices: readonly string[], on: boolean): void
}

/** The items by their document, each with a box to tick (unit tests render it with `react-dom/server`). */
export function ReturnedList({ answer, chosen, disabled, onChoose }: ReturnedListProps) {
  const { t } = useTranslation()
  const id = useId()
  const documents = answer.documents.filter((d) => d.items.length > 0)
  const all = documents.flatMap((d) => d.items.map((i) => choiceOf(d.documentId, i)))
  if (all.length === 0) return <p className="text-label-sm" data-returned-nothing="">{t('specs.docFiles.returned.nothing')}</p>
  const count = all.filter((c) => chosen.has(c)).length
  const unsure = documents.some((d) => d.items.some((i) => i.place === 'unsure'))
  const list = (d: ReturnedDocument, labelledBy?: string) => (
    <ul className="flex flex-col divide-y divide-border text-label-sm" {...(labelledBy ? { 'aria-labelledby': labelledBy } : { 'aria-label': t('specs.docFiles.returned.list') })}>
      {d.items.map((item) => {
        const choice = choiceOf(d.documentId, item)
        return <ItemRow key={item.key} item={item} checked={chosen.has(choice)} disabled={disabled} onChange={(on) => onChoose([choice], on)} />
      })}
    </ul>
  )
  return (
    <div className="flex flex-col gap-2">
      {unsure && <p className="text-label-sm text-foreground/70">{t('specs.docFiles.returned.unsureHint')}</p>}
      <label className="flex items-center gap-2 text-label-sm font-medium">
        <input
          type="checkbox"
          checked={count === all.length}
          ref={(box) => {
            if (box) box.indeterminate = count > 0 && count < all.length
          }}
          disabled={disabled}
          onChange={(event) => onChoose(all, event.target.checked)}
          className="size-4 shrink-0 accent-accent-solid"
          data-returned-all=""
        />
        {t('specs.docFiles.returned.chosen', { chosen: count, count: all.length })}
      </label>
      {documents.map((d) =>
        documents.length > 1 || answer.madeFrom === 'other' ? (
          <section key={d.documentId} className="flex flex-col gap-1" data-returned-document={d.documentId}>
            <h3 id={`${id}-${d.documentId}`} className="break-words text-label-sm font-semibold">{d.title}</h3>
            {list(d, `${id}-${d.documentId}`)}
          </section>
        ) : (
          <div key={d.documentId} data-returned-document={d.documentId}>{list(d)}</div>
        ),
      )}
    </div>
  )
}

export function ReturnedOutcome({ outcome }: { outcome: Outcome }) {
  const { t } = useTranslation()
  const { comments, suggestions, already, failed } = outcome
  return (
    <div className="flex flex-col gap-2 text-label-sm" data-returned-outcome="">
      {comments > 0 && <p>{t('specs.docFiles.returned.done.comments', { count: comments })}</p>}
      {suggestions > 0 && <p>{t('specs.docFiles.returned.done.suggestions', { count: suggestions })}</p>}
      {already > 0 && <p>{t('specs.docFiles.returned.done.already', { count: already })}</p>}
      {failed.length > 0 && (
        <>
          <Notice>{t('specs.docFiles.returned.done.failed', { count: failed.length })}</Notice>
          <ul className="flex list-disc flex-col gap-1 ps-5">
            {failed.map(({ item, failure }) => (
              <li key={item.key} className="break-words" data-returned-failed={failure}>
                {writtenBy(item, t)}: “{shown(item.text || item.words).slice(0, 200)}” {t(FAILURE_KEYS[failure])}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

type Step =
  | { at: 'pick'; reading: boolean }
  | { at: 'list'; answer: ReturnedFileAnswer }
  /** `next`: the batch that is sent now, or that failed. */
  | { at: 'adding'; answer: ReturnedFileAnswer; batches: Batch[]; done: { batch: Batch; items: Awaited<ReturnType<typeof addBatch>> }[] }
  | { at: 'done'; outcome: Outcome }

export interface ReturnedFileDialogProps {
  orgId: string
  documentId: string
  client: Client
  onClose(): void
  /** Something was written. */
  onAdded(): void
}

export function ReturnedFileDialog({ orgId, documentId, client, onClose, onAdded }: ReturnedFileDialogProps) {
  const { t } = useTranslation()
  const [step, setStep] = useState<Step>({ at: 'pick', reading: false })
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const input = useRef<HTMLInputElement>(null)
  // closed while the file is read: its answer is nobody's
  const reading = useRef(0)

  async function read(file: File) {
    const turn = ++reading.current
    const refused = refusedReturnedFile(file)
    setProblem(refused)
    if (refused) return setStep({ at: 'pick', reading: false })
    setStep({ at: 'pick', reading: true })
    try {
      const answer = await readReturnedFile(client, orgId, documentId, file)
      if (turn !== reading.current) return
      setChosen(firstChoice(answer))
      setStep({ at: 'list', answer })
    } catch (error) {
      if (turn !== reading.current) return
      setProblem(returnedProblem(error))
      setStep({ at: 'pick', reading: false })
    }
  }

  async function add(from: Extract<Step, { at: 'adding' }>) {
    setProblem(null)
    let now = from
    setStep(now)
    try {
      for (const batch of from.batches.slice(from.done.length)) {
        const items = await addBatch(client, orgId, batch)
        now = { ...now, done: [...now.done, { batch, items }] }
        setStep(now)
      }
      setStep({ at: 'done', outcome: outcomeOf(now.done) })
    } catch (error) {
      setProblem(returnedProblem(error))
    }
    if (now.done.length > 0) onAdded()
  }

  function picked(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    // the same file can be picked again after it was changed
    event.target.value = ''
    if (file) void read(file)
  }

  const isReading = step.at === 'pick' && step.reading
  const adding = step.at === 'adding' && problem === null
  const pick = (label: string, primary: boolean) => {
    const Button = primary ? PrimaryButton : SecondaryButton
    return (
      <Button onClick={() => input.current?.click()} disabled={isReading} aria-disabled={isReading} data-returned-pick="">
        {isReading ? t('specs.docFiles.returned.reading') : label}
      </Button>
    )
  }
  return (
    <SettingsDialog
      name="returned-file"
      wide="lg"
      scrollBody
      title={t('specs.docFiles.returned.title')}
      description={step.at === 'pick' ? <p>{t('specs.docFiles.returned.description')}</p> : undefined}
      busy={adding}
      onClose={() => {
        reading.current++
        onClose()
      }}
      onSubmit={() => {
        if (step.at === 'list' && chosen.size > 0) void add({ at: 'adding', answer: step.answer, batches: batchesOf(step.answer, chosen), done: [] })
      }}
      actions={
        step.at === 'done' ? (
          <PrimaryButton autoFocus onClick={onClose} data-returned-close="">{t('specs.docFiles.close')}</PrimaryButton>
        ) : step.at === 'adding' ? (
          <>
            <SecondaryButton onClick={onClose} disabled={adding}>{t('specs.docFiles.close')}</SecondaryButton>
            <PrimaryButton onClick={() => void add(step)} disabled={adding} aria-disabled={adding} data-returned-add="">
              {adding ? t('specs.docFiles.returned.adding') : t('specs.project.retry')}
            </PrimaryButton>
          </>
        ) : (
          <>
            <SecondaryButton
              onClick={() => {
                reading.current++
                onClose()
              }}
            >
              {t('specs.docFiles.cancel')}
            </SecondaryButton>
            {step.at === 'pick' ? (
              pick(t('specs.docFiles.returned.choose'), true)
            ) : (
              <>
                {pick(t('specs.docFiles.returned.another'), false)}
                <PrimaryButton type="submit" disabled={chosen.size === 0} aria-disabled={chosen.size === 0} data-returned-add="">
                  {t('specs.docFiles.returned.add', { count: chosen.size })}
                </PrimaryButton>
              </>
            )}
          </>
        )
      }
    >
      <input ref={input} type="file" accept=".docx" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={picked} data-returned-file="" />
      {step.at === 'pick' && <p className="text-label-sm text-foreground/70">{t('specs.docFiles.returned.hint', { mb: RETURNED_FILE_LIMITS.bytes / 1024 / 1024 })}</p>}
      <div aria-live="polite" className="flex flex-col gap-2 empty:hidden">
        <SpecsProblemNotice problem={problem} />
        {step.at === 'list' && <ReturnedNotices answer={step.answer} />}
        {step.at === 'done' && <ReturnedOutcome outcome={step.outcome} />}
      </div>
      {(step.at === 'list' || step.at === 'adding') && (
        <ReturnedList
          answer={step.answer}
          chosen={chosen}
          disabled={step.at === 'adding'}
          onChoose={(choices, on) =>
            setChosen((before) => {
              const next = new Set(before)
              for (const choice of choices) {
                if (on) next.add(choice)
                else next.delete(choice)
              }
              return next
            })
          }
        />
      )}
    </SettingsDialog>
  )
}
