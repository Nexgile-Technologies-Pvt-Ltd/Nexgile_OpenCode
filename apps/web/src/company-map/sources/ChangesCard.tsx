/**
 * "ERP changed on 30 December" (CMP-8, #2440): what is not as it was in a source, which entries that hits, and the press that puts it right. It stands below the sources, and on the page of the one
 * that changed. Who may not decide reads the same without the buttons.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Table2, TriangleAlert } from 'lucide-react'
import { createIdempotencyKey, type CompanyMapSourceChange, type CompanyMapSourceChanges, type CompanyMapSourceChangesList } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { NotRead, Refused } from '../../cloud/data/parts'
import { CARD, FIELD, LINK } from '../../cloud/looks'
import { mark, marked } from '../../cloud/public-code/parts'
import { useAnswer, type Read } from '../../cloud/use-answer'
import { useStep } from '../../cloud/use-step'
import { formatDateTime, formatNumber, formatRelative } from '../../format'
import { PrimaryButton, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { apart, shortName } from '../../shell/display'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ShellLink } from '../../shell/ShellLink'
import { draftOfTable, entriesOfSource, entryPath } from '../paths'
import { type Answer, allAgain, allTheSame, changesProblem, chosenFit, countsOf, dayOf, doneWords, fitText, meansNow, repairWords, tableText, whatHappened, whyFits } from './changes'

/** The entries change with a press here, and a source that is read again tells it within the half minute. */
const REREAD_MS = 20_000
/** While it is read again somebody waits for it. */
const SOON_MS = 3_000
const FIRST = 5
/** So many entries stand there by their names. Of more, the first one does, and the others are counted. */
const NAMED = 2
const SMALL = 'min-h-8 px-3 pointer-coarse:min-h-11'
/** A way to another page that stands where the other lines have a button. */
const GO = `${SECONDARY_BUTTON_CLASS} ${SMALL}`
const CELL = 'px-3 py-3 align-top @max-[44rem]:block @max-[44rem]:px-0 @max-[44rem]:py-1'
const HEAD = 'px-3 py-2 text-start text-label-sm font-medium text-secondary'
const CODE = 'font-mono text-label-sm wrap-anywhere'

/** Of every source, or of this one. */
export function useChanges(source: string | null, isShown = true): Read<CompanyMapSourceChangesList> {
  const { orgId } = useCurrentOrg()
  const read = useAnswer(`${orgId}|${source ?? ''}`, (signal) => platform.call('companyMap.sourceChanges', { params: { orgId }, query: source === null ? {} : { source } }, { signal }))
  const isSoon = read.value?.items.some(({ isBeingRead }) => isBeingRead) ?? false
  usePeriodicRefresh(() => { if (isShown && !read.reading) read.again() }, isSoon ? SOON_MS : REREAD_MS)
  return read
}

/** How many changes of a source wait for a word. */
export function ChangesPill({ count }: { count: number }) {
  const { t } = useTranslation()
  return count === 0 ? null : <span className="inline-block max-w-full shrink-0 rounded-full bg-info-tint px-2.5 py-0.5 text-caption font-medium text-info" data-said="changes">{t('companyMap.changes.badge', { count, number: formatNumber(count) })}</span>
}

/** Every source that changed. `onChanged`: entries count again, so what stands about them elsewhere on the page is old. */
export function Changes({ read, onChanged }: { read: Read<CompanyMapSourceChangesList>; onChanged(): void }) {
  // an object, because two presses in a row can have the same words
  const [done, setDone] = useState<{ words: string } | null>(null)
  const said = useRef<HTMLParagraphElement>(null)
  // what somebody pressed is gone with its button
  useEffect(() => { if (done !== null) said.current?.focus() }, [done])
  const items = (read.value?.items ?? []).filter(({ total, newTables }) => total + newTables.total > 0)
  if (read.error !== null) return <NotRead error={read.error} reading={read.reading} onRetry={read.again} describe={changesProblem} />
  return (
    <div className="flex min-w-0 flex-col gap-4 empty:hidden" data-source-changes={items.length}>
      {done !== null && <p ref={said} tabIndex={-1} role="status" className="rounded-md bg-success-tint px-3 py-2 text-label-sm wrap-anywhere outline-none" data-changes-done="">{done.words}</p>}
      {items.map((one) => (
        <ChangesCard
          key={one.source} changes={one} may={read.value!.may} onOld={read.again}
          onDone={(words) => { setDone({ words }); read.again(); onChanged() }}
        />
      ))}
    </div>
  )
}

interface CardProps {
  changes: CompanyMapSourceChanges
  may: CompanyMapSourceChangesList['may']
  onDone(words: string): void
  onOld(): void
}
function ChangesCard({ changes: of, may, onDone, onOld }: CardProps) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const id = useId()
  const [isAll, setAll] = useState(false)
  const [isAsking, setAsking] = useState(false)
  const { busy, error, run } = useStep()
  const { source, foundAt, readAt, isBeingRead, changes, total, newTables, mark: seen } = of
  const name = shortName(of.name)
  const params = { orgId, source }
  const press = (answers: Answer[]) => run(async () => {
    try {
      const came = await platform.call('companyMap.answerChanges', { params, body: { mark: seen, answers } }, { idempotencyKey: createIdempotencyKey() })
      onDone(doneWords(came, apart(name), t))
    } catch (refused) {
      if (changesProblem(refused).isOld) onOld()
      throw refused
    }
  })
  const look = () => run(async () => {
    await platform.call('companyMap.lookAgain', { params, body: {} })
    onOld()
  })
  const repair = () => run(async () => {
    setAsking(true)
    try { onDone(repairWords(await platform.call('companyMap.askRepair', { params, body: {} }), apart(name), t)) } finally { setAsking(false) }
  })
  const [same, again] = [allTheSame(of), allAgain(of)]
  const shown = isAll ? changes : changes.slice(0, FIRST)
  const tables = isAll ? newTables.tables : newTables.tables.slice(0, Math.max(0, FIRST - shown.length) || 1)
  const left = total + newTables.total - shown.length - tables.length
  const Icon = total > 0 ? TriangleAlert : Table2
  return (
    <section aria-labelledby={id} className={`${CARD} @container flex flex-col gap-3 p-3 sm:p-4`} data-changes-of={source} data-changes={total}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3 id={id} className="flex min-w-0 items-start gap-2 text-label-lg font-semibold">
            <Icon aria-hidden="true" className={`mt-1 size-4 shrink-0 ${total > 0 ? 'text-info' : 'text-accent'}`} />
            <span className="min-w-0 wrap-anywhere">{foundAt === null ? t('companyMap.changes.titleNew', { source: apart(name) }) : t('companyMap.changes.title', { source: apart(name), day: dayOf(foundAt) })}</span>
          </h3>
          <p role="status" className="text-label-sm text-secondary" data-being-read={isBeingRead || undefined}>
            {isBeingRead ? t('companyMap.changes.beingRead') : <time dateTime={readAt} title={formatDateTime(readAt)}>{t('companyMap.sources.readAt', { when: formatRelative(readAt) })}</time>}
          </p>
        </div>
        <div className="flex min-w-0 flex-wrap gap-2">
          {again.length > 1 && <PrimaryButton className={SMALL} disabled={busy} onClick={() => press(again)} data-all-again="">{t('companyMap.changes.allAgain')}</PrimaryButton>}
          {same.length > 1 && <PrimaryButton className={SMALL} disabled={busy} onClick={() => press(same)} data-all-same="">{t('companyMap.changes.allSame')}</PrimaryButton>}
          {changes.some(({ isForAgent }) => isForAgent) && <SecondaryButton className={SMALL} disabled={busy} onClick={repair} data-ask-repair="">{t('companyMap.changes.repair.ask')}</SecondaryButton>}
          {may.look && <SecondaryButton className={SMALL} disabled={busy || isBeingRead} onClick={look} data-look-again="">{t('companyMap.changes.look')}</SecondaryButton>}
        </div>
      </div>
      {isAsking && <p role="status" className="text-label-sm text-secondary" data-asking-repair="">{t('companyMap.changes.repair.asking')}</p>}
      <Refused error={error} describe={changesProblem} />
      <table className="w-full min-w-0 text-label @max-[44rem]:block" aria-labelledby={id}>
        <thead className="@max-[44rem]:sr-only">
          <tr>
            <th scope="col" className={`${HEAD} w-[42%]`}>{t('companyMap.changes.head.what')}</th>
            <th scope="col" className={HEAD}>{t('companyMap.changes.head.hits')}</th>
            <th scope="col" className={`${HEAD} w-[26%]`}><span className="sr-only">{t('companyMap.changes.head.do')}</span></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border border-t border-border @max-[44rem]:block">
          {shown.map((change) => <Row key={change.id} change={change} source={source} busy={busy} mayAnswer={may.answer} onPress={(answer) => press([answer])} />)}
          {tables.map((table) => (
            <tr key={tableText(table)} className="@max-[44rem]:block @max-[44rem]:py-2" data-new-table={tableText(table)}>
              <td className={CELL}>{marked(t('companyMap.changes.table.new', { name: mark('name') }), { name: <code className={CODE} dir="auto">{tableText(table)}</code> })}</td>
              <td className={`${CELL} text-secondary`}>{t('companyMap.changes.nothingYet')}</td>
              <td className={CELL}>
                {may.look && <ShellLink href={draftOfTable(slug, source, tableText(table))} className={GO} aria-label={t('companyMap.changes.draftFor', { table: tableText(table) })} data-draft-it="">{t('companyMap.changes.draft')}</ShellLink>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {left > 0 && !isAll && <button type="button" className={`${LINK} self-start pointer-coarse:min-h-11`} onClick={() => setAll(true)} data-all-changes="">{t('companyMap.changes.all', { count: total + newTables.total, number: formatNumber(total + newTables.total) })}</button>}
      {left > 0 && isAll && <p className="text-label-sm text-secondary" data-more-changes={left}>{t('companyMap.changes.more', { count: left, number: formatNumber(left) })}</p>}
    </section>
  )
}

interface RowProps {
  change: CompanyMapSourceChange
  source: string
  busy: boolean
  mayAnswer: boolean
  onPress(answer: Answer): void
}
function Row({ change, source, busy, mayAnswer, onPress }: RowProps) {
  const { t } = useTranslation()
  const { slug } = useCurrentOrg()
  const id = useId()
  const [picked, setPicked] = useState<string | null>(null)
  const { id: of, answers, fits, hits, isLikely, state } = change
  const { key, names, values } = whatHappened(change)
  const marks = Object.fromEntries(Object.entries(names).map(([name]) => [name, mark(name)]))
  const sentence = t(key, { ...names, ...values })
  const why = whyFits(change)
  const fit = chosenFit(change, picked)
  const isChoice = answers.includes('same') && !isLikely
  const named = hits.entries.slice(0, hits.total + hits.others <= NAMED ? NAMED : 1)
  const counts = countsOf(change, named.length, t)
  const { key: means, until } = meansNow(change)
  const go = hits.total === 1 && hits.entries[0] ? entryPath(slug, hits.entries[0]) : entriesOfSource(slug, source, state === 'stopped' || state === 'back' ? 'outdated' : null)
  return (
    <tr className="@max-[44rem]:block @max-[44rem]:py-2" data-change={of} data-change-state={state} data-change-code={change.code}>
      <td className={CELL} id={`${id}-what`}>
        <span className="wrap-anywhere">{marked(t(key, { ...marks, ...values }), Object.fromEntries(Object.entries(names).map(([name, value]) => [name, <code key={name} className={CODE} dir="auto">{value}</code>])))}</span>
        {change.partners !== null && state !== 'back' && <span className="block text-label-sm text-secondary" data-keys-looked-at={change.partners.keys}>{t('companyMap.changes.partners.looked', { count: change.partners.keys, number: formatNumber(change.partners.keys) })}</span>}
        {why !== null && state !== 'back' && <span className="block text-label-sm text-secondary">{t(why)}</span>}
        {isChoice && (
          <span className="mt-1.5 flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-fit`} className="text-label-sm text-secondary">{t('companyMap.changes.which')}</label>
            <select id={`${id}-fit`} value={fit === -1 ? '' : fitText(change, fits[fit]!)} disabled={busy} onChange={({ target }) => setPicked(target.value)} className={`${FIELD} h-9 w-full max-w-72 font-mono text-label-sm pointer-coarse:h-11`} data-which="">
              <option value="">{t('studio.map.questions.form.choose')}</option>
              {fits.map((one) => <option key={fitText(change, one)} value={fitText(change, one)}>{fitText(change, one)}</option>)}
            </select>
          </span>
        )}
      </td>
      <td className={CELL} data-hits={hits.total}>
        <span className="wrap-anywhere">
          {named.map((entry, n) => <Comma key={`${entry.kind}/${entry.id}`} isFirst={n === 0}><ShellLink href={entryPath(slug, entry)} className={`${LINK} !text-label`}><bdi>{written(entry.title)}</bdi></ShellLink></Comma>)}
          {counts.length > 0 && <Comma isFirst={named.length === 0}>{counts.join(', ')}</Comma>}
        </span>
        <span className="block text-label-sm text-secondary" data-means={state}>{t(means, { count: hits.total + hits.others, ...(until !== null && { until: formatDateTime(until) }) })}</span>
        {hits.byHand > 0 && change.code === 'gone' && state !== 'back' && <span className="block text-label-sm text-secondary" data-by-hand={hits.byHand}>{t('companyMap.changes.byHand', { count: hits.byHand, number: formatNumber(hits.byHand) })}</span>}
      </td>
      <td className={CELL}>
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          {answers.includes('again') && <SecondaryButton className={SMALL} disabled={busy} aria-describedby={`${id}-what`} onClick={() => onPress({ id: of, is: 'again' })} data-answer="again">{t('companyMap.changes.again')}</SecondaryButton>}
          {answers.includes('same') && <SecondaryButton className={SMALL} disabled={busy || fit === -1} aria-describedby={`${id}-what`} onClick={() => onPress({ id: of, is: 'same', fit })} data-answer="same">{t('companyMap.changes.same')}</SecondaryButton>}
          {answers.includes('right') && <SecondaryButton className={SMALL} disabled={busy} aria-describedby={`${id}-what`} onClick={() => onPress({ id: of, is: 'right' })} data-answer="right">{t('companyMap.changes.right')}</SecondaryButton>}
          {answers.length === 0 && <ShellLink href={go} className={GO} aria-label={t('companyMap.changes.openFor', { what: sentence })} data-open-hits="">{t('companyMap.changes.open')}</ShellLink>}
        </span>
        {!mayAnswer && state !== 'waiting' && <span className="mt-1 block text-label-sm text-secondary" data-others-decide="">{t('companyMap.changes.othersDecide')}</span>}
      </td>
    </tr>
  )
}

const Comma = ({ isFirst, children }: { isFirst: boolean; children: ReactNode }): ReactNode => <>{!isFirst && ', '}{children}</>
