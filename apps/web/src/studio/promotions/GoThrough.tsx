/**
 * Goes through what both branches changed, one place after the other (BLD-9): where it is, what each of the two says, and whose words stand there from now on. Nothing is chosen
 * before a person chooses it, and what they leave open stays open.
 */
import { Suspense, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { changedWords, describeChanges } from '@nexgile/agent-spec/changes'
import { bytesOfWords, readPackage, type PackageFiles } from '@nexgile/agent-spec/files'
import type { StudioPromotionConflict, StudioPromotionDecision, StudioPromotionSide } from '@nexgile/platform-client'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { hunksOf } from '../changes/comparison'
import { Lines } from '../changes/InFiles'
import { FOCUS, Reading } from '../changes/parts'
import { sentenceOf, textOf } from '../changes/sentences'
import { placesOf } from '../changes/places'
import { useRead } from '../changes/use-read'
import { besideOf, decisionOf, keyOf, placeOf, shownOf, stepOf, withDecision, type Around, type Shown } from './decide'

const StepPicture = lazyPart(() => import('./StepPicture'))

const SIDES = ['theirs', 'mine'] as const
export type SideNames = Readonly<Record<StudioPromotionSide, string>>
type Texts = Readonly<Record<StudioPromotionSide, string | undefined>>
/** The words of the file of a place, with the words of each of the two there. `beside`: what was decided about other places of it. Undefined: this one has no such file. */
export type TextsOf = (conflict: StudioPromotionConflict, beside: readonly StudioPromotionDecision[], signal: AbortSignal) => Promise<Texts>

export interface GoThroughProps {
  /** The ones to go through, and how many there are in all. */
  conflicts: readonly StudioPromotionConflict[]
  total: number
  names: SideNames
  around: Around
  files: PackageFiles
  /** What was decided before: it stands chosen. */
  decisions: readonly StudioPromotionDecision[]
  /** Null: only what stands in the place itself is shown. */
  textsOf: TextsOf | null
  onDecide(decisions: StudioPromotionDecision[]): void
  onClose(): void
}

const VALUE = 'min-w-0 text-label-sm whitespace-pre-wrap wrap-anywhere'
const CHOSEN = 'border-accent bg-accent-tint'

/** Words that only one of the two has are marked with a line, and not only with a colour. */
function Marked({ theirs, mine, side }: { theirs: string; mine: string; side: StudioPromotionSide }) {
  const pieces = useMemo(() => changedWords(theirs, mine), [theirs, mine])
  return <>{pieces.map(({ kind, text }, at) => (kind === 'same' ? <span key={at}>{text}</span> : kind === (side === 'mine' ? 'added' : 'removed') ? <mark key={at} className="rounded-sm bg-info-tint px-0.5 text-foreground underline decoration-1 underline-offset-2">{text}</mark> : null))}</>
}

interface TakeProps {
  group: string
  side: StudioPromotionSide
  label: string
  chosen: StudioPromotionSide | null
  onTake(side: StudioPromotionSide): void
}
const Take = ({ group, side, label, chosen, onTake }: TakeProps) => (
  <label className="flex min-h-8 min-w-0 cursor-pointer items-start gap-2 text-label-sm font-medium" data-take={side}>
    <input type="radio" name={group} value={side} checked={chosen === side} onChange={() => onTake(side)} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]" />
    <bdi className="min-w-0 wrap-anywhere">{label}</bdi>
  </label>
)

/** A row of a decision table: the row as each of the two has it, one below the other, and what is different in it marked. */
function RowOfBoth({ shown, take }: { shown: Extract<Shown, { form: 'row' }>; take: Omit<TakeProps, 'side' | 'label'> & { labels: SideNames } }) {
  const { t } = useTranslation()
  const { columns, apart } = shown
  return (
    <div className="@container min-w-0">
      <table role="table" className="w-full table-fixed border-separate border-spacing-0 overflow-hidden rounded-lg border border-border text-label-sm @max-2xl:block" data-row-of-both={apart.size}>
        <thead role="rowgroup" className="bg-sunken @max-2xl:sr-only">
          <tr role="row">
            <th role="columnheader" scope="col" className="w-[26%] px-3 py-2 text-start font-medium text-secondary">{t('studio.promotions.through.whose')}</th>
            {columns.map(({ name, title, isResult }) => <th key={name} role="columnheader" scope="col" dir="auto" className={`px-3 py-2 text-start font-medium wrap-anywhere ${isResult ? 'text-foreground' : 'text-secondary'}`}>{title}</th>)}
          </tr>
        </thead>
        <tbody role="rowgroup" className="@max-2xl:block">
          {SIDES.map((side) => (
            <tr key={side} role="row" className={`@max-2xl:flex @max-2xl:flex-col @max-2xl:gap-1.5 @max-2xl:border-t @max-2xl:border-border @max-2xl:p-3 first:@max-2xl:border-t-0 ${take.chosen === side ? 'bg-accent-tint' : ''}`} data-row-side={side}>
              <th role="rowheader" scope="row" className="border-t border-border px-3 py-2 text-start align-top font-normal @max-2xl:border-0 @max-2xl:p-0"><Take {...take} side={side} label={take.labels[side]} /></th>
              {columns.map(({ name, title }) => (
                <td key={name} role="cell" dir="auto" className="border-t border-border px-3 py-2 align-top wrap-anywhere @max-2xl:border-0 @max-2xl:p-0" data-cell={name} data-apart={apart.has(name) || undefined}>
                  <span aria-hidden="true" className="hidden text-secondary @max-2xl:inline">{title}: </span>
                  {apart.has(name) ? <mark className="rounded-sm bg-info-tint px-0.5 font-semibold text-foreground underline decoration-1 underline-offset-2">{shown[side][name]}</mark> : shown[side][name]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Each thing that differs, with what the two say about it beside each other. */
function Differing({ lines, take }: { lines: Extract<Shown, { form: 'differences' }>['lines']; take: Omit<TakeProps, 'side' | 'label'> & { labels: SideNames } }) {
  const { t } = useTranslation()
  const hasNames = lines.some(({ name }) => name !== '')
  return (
    <table className="w-full table-fixed border-separate border-spacing-0 overflow-hidden rounded-lg border border-border text-label-sm" data-differences={lines.length}>
      <thead className="bg-sunken">
        <tr>
          {hasNames && <th scope="col" className="w-[28%] px-3 py-2 text-start align-top font-medium text-secondary">{t('studio.promotions.through.what')}</th>}
          {SIDES.map((side) => <th key={side} scope="col" className={`px-3 py-2 text-start align-top font-normal ${take.chosen === side ? 'bg-accent-tint' : ''}`}><Take {...take} side={side} label={take.labels[side]} /></th>)}
        </tr>
      </thead>
      <tbody>
        {lines.map((line, at) => (
          <tr key={at}>
            {hasNames && <th scope="row" dir="auto" className="border-t border-border px-3 py-2 text-start align-top font-medium wrap-anywhere">{line.name}</th>}
            {SIDES.map((side) => (
              <td key={side} dir="auto" className={`border-t border-border px-3 py-2 align-top ${VALUE} ${take.chosen === side ? 'bg-accent-tint' : ''}`} data-says={side}>
                {line[side] === null ? <span className="text-secondary">{t('studio.git.conflict.nothing')}</span> : line[side]}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Cards({ take, children }: { take: Omit<TakeProps, 'side' | 'label'> & { labels: SideNames }; children?(side: StudioPromotionSide): ReactNode }) {
  return (
    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
      {SIDES.map((side) => (
        <div key={side} className={`flex min-w-0 flex-col gap-2 rounded-lg border px-3 py-2 ${take.chosen === side ? CHOSEN : 'border-border bg-raised'}`} data-says={side}>
          <Take {...take} side={side} label={take.labels[side]} />
          {children?.(side)}
        </div>
      ))}
    </div>
  )
}

/** Sentences that are shown before the rest is folded in. */
const SENTENCES = 4

/** Outside of the dialog, so that a test reads it without a browser. */
export function OnePlace({ conflict, chosen, onTake, names, around, files, read }: {
  conflict: StudioPromotionConflict
  chosen: StudioPromotionSide | null
  onTake(side: StudioPromotionSide): void
  /** Null: only what stands in the place itself is shown. */
  read: ((signal: AbortSignal) => Promise<Texts>) | null
} & Pick<GoThroughProps, 'names' | 'around' | 'files'>) {
  const { t } = useTranslation()
  const group = useId()
  const shown = useMemo(() => shownOf(conflict, around), [conflict, around])
  const step = useMemo(() => stepOf(conflict), [conflict])
  const { value: texts, error, reading } = useRead(read)
  const { file } = conflict
  // what changes for whoever takes the words of the branch that comes, in the sentences of every comparison
  const sentences = useMemo(() => {
    if (!texts) return []
    const [before, after] = SIDES.map((side) => readPackage(new Map(texts[side] === undefined ? [] : [[file, bytesOfWords(texts[side])]])).package)
    try {
      return describeChanges(before!, after!).changes.map((change) => {
        const said = change as unknown as Parameters<typeof sentenceOf>[0]
        return [...placesOf(said, t).slice(1), textOf(sentenceOf(said, t, around.titles(change.part === 'workflows' ? change.id : undefined)))]
      })
    } catch {
      return [] // the lines of the file say it
    }
  }, [texts, file, around, t])
  const labels: SideNames = shown.form === 'gone'
    ? shown.by === 'theirs' ? { theirs: t('studio.promotions.through.stayAway', { name: names.theirs }), mine: t('studio.promotions.through.haveBack', { name: names.mine }) } : { theirs: t('studio.promotions.through.keep', { name: names.theirs }), mine: t('studio.promotions.through.takeAway', { name: names.mine }) }
    : { theirs: t('studio.promotions.through.keep', { name: names.theirs }), mine: t('studio.promotions.through.take', { name: names.mine }) }
  const take = { group, chosen, onTake, labels }
  const isInFiles = shown.form === 'files' || shown.form === 'gone'
  return (
    <>
      <fieldset className="m-0 min-w-0 border-0 p-0" data-shown={shown.form}>
        <legend className="sr-only">{t('studio.promotions.through.question')}</legend>
        {shown.form === 'gone' && <p className="mb-3 text-label" data-gone={shown.by}>{t('studio.promotions.through.gone', { by: names[shown.by], other: names[shown.by === 'theirs' ? 'mine' : 'theirs'] })}</p>}
        {shown.form === 'row' ? <RowOfBoth shown={shown} take={take} />
          : shown.form === 'differences' ? <Differing lines={shown.lines} take={take} />
          : shown.form === 'text' ? <Cards take={take}>{(side) => <p dir="auto" tabIndex={0} role="group" aria-label={names[side]} className={`max-h-72 overflow-auto rounded-md bg-sunken px-2 py-1.5 ${VALUE} ${FOCUS}`}><Marked theirs={shown.theirs} mine={shown.mine} side={side} /></p>}</Cards>
          : <Cards take={take} />}
      </fieldset>
      {sentences.length > 0 && shown.form !== 'gone' && (
        <div className="flex min-w-0 flex-col gap-1" data-in-sentences={sentences.length}>
          <p className="text-label-sm font-medium">{t('studio.promotions.through.sentences', { name: names.mine })}</p>
          <ul role="list" className="ms-4 flex min-w-0 list-disc flex-col gap-0.5 text-label-sm">
            {sentences.slice(0, SENTENCES).map((pieces, at) => <li key={at} dir="auto" className="wrap-anywhere">{pieces.join(' › ')}</li>)}
          </ul>
          {sentences.length > SENTENCES && <p className="ms-4 text-label-sm text-secondary">{t('studio.promotions.through.moreSentences', { count: sentences.length - SENTENCES, number: formatNumber(sentences.length - SENTENCES) })}</p>}
        </div>
      )}
      {isInFiles && read && (
        <div className="flex min-w-0 flex-col gap-1" data-lines-of-both="">
          {reading ? <Reading text={t('studio.changes.files.reading')} /> : error !== null ? <p className="text-label-sm">{t('studio.promotions.through.noWords')}</p> : texts && <>
            <p className="text-label-sm text-secondary">{t('studio.promotions.through.lines', { theirs: names.theirs, mine: names.mine })}</p>
            <div className="max-h-80 min-w-0 overflow-y-auto"><Lines hunks={hunksOf(texts.theirs ?? '', texts.mine ?? '')} wanted={null} name={t('studio.changes.files.linesOf', { file })} /></div>
          </>}
        </div>
      )}
      {step && around.model.workflows[step.workflow] && <Suspense fallback={null}><StepPicture key={`${step.workflow} ${step.step}`} files={files} model={around.model} {...step} /></Suspense>}
    </>
  )
}

export function GoThrough({ conflicts, total, names, around, files, decisions, textsOf, onDecide, onClose }: GoThroughProps) {
  const { t } = useTranslation()
  const [at, setAt] = useState(() => Math.max(0, conflicts.findIndex((conflict) => !decisions.some((one) => keyOf(one) === keyOf(conflict)))))
  const conflict = conflicts[at]!
  const chosen = decisions.find((one) => keyOf(one) === keyOf(conflict))?.take ?? null
  const place = useMemo(() => placeOf(conflict, around), [conflict, around])
  const heading = useRef<HTMLHeadingElement>(null)
  const first = useRef(true)
  // a choice in this place changes nothing that is read for it, so it is read once and does not flicker
  const beside = JSON.stringify(besideOf(decisions, conflict))
  const read = useMemo(() => textsOf && ((signal: AbortSignal) => textsOf(conflict, JSON.parse(beside) as StudioPromotionDecision[], signal)), [textsOf, conflict, beside])
  useEffect(() => {
    // the next question is read out from its beginning; the dialog itself has said the first one
    if (!first.current) heading.current?.focus()
    first.current = false
  }, [at])
  const take = useCallback((side: StudioPromotionSide) => onDecide(withDecision(decisions, decisionOf(conflict, side))), [onDecide, decisions, conflict])
  const isLast = at === conflicts.length - 1
  const next = () => (isLast ? onClose() : setAt(at + 1))
  return (
    <SettingsDialog
      name="go-through" title={t('studio.promotions.through.title')} description={<p>{t('studio.promotions.through.about')}</p>} wide="xl" scrollBody steady onClose={onClose} onSubmit={next}
      actions={<>
        <span className="me-auto text-label-sm text-secondary" data-through-at={at + 1}>{t('studio.promotions.through.at', { at: formatNumber(at + 1), all: formatNumber(total) })}</span>
        {at > 0 && <SecondaryButton onClick={() => setAt(at - 1)} data-through-back="">{t('studio.promotions.through.back')}</SecondaryButton>}
        <PrimaryButton type="submit" data-through-next="">{t(isLast ? 'studio.promotions.through.done' : chosen ? 'studio.promotions.through.next' : 'studio.promotions.through.later')}</PrimaryButton>
      </>}
    >
      <div className="flex min-w-0 flex-col gap-4" data-place={conflict.file} data-chosen={chosen ?? ''}>
        <div className="min-w-0">
          {place.length > 1 && <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{place.slice(0, -1).join(' › ')}</p>}
          <h3 ref={heading} tabIndex={-1} dir="auto" className="text-label-lg font-semibold outline-none wrap-anywhere">{place.at(-1)}</h3>
        </div>
        <OnePlace key={keyOf(conflict)} conflict={conflict} chosen={chosen} onTake={take} names={names} around={around} files={files} read={read} />
      </div>
    </SettingsDialog>
  )
}
