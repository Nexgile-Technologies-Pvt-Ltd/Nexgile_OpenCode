/**
 * "Sales handbook changed on 30 December" (DRF-3, #2448): what the documents of Knowledge say now that they did not say when the entries of the map were approved, which entries that hits, and the
 * press that puts it right. Whoever may not open the document reads that it changed, and no word of it.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileWarning } from 'lucide-react'
import { createIdempotencyKey, type CompanyMapPaperChange, type CompanyMapPaperChanges } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { NotRead, Refused } from '../../cloud/data/parts'
import { CARD, LINK } from '../../cloud/looks'
import { useAnswer } from '../../cloud/use-answer'
import { useStep } from '../../cloud/use-step'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { apart, shortName } from '../../shell/display'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ShellLink } from '../../shell/ShellLink'
import { usePaperHref } from '../paper'
import { outdatedEntries } from '../paths'
import { CELL, ChangesHead, DoneNote, GO, HitsCell, SMALL, useDone, wayToHits } from './change-parts'
import { changesProblem, dayOf, doneWords, whatThePaperSays } from './changes'

/** A document is looked at once a minute. */
const REREAD_MS = 30_000
const FIRST = 5

/** Every document because of which somebody has to look at an entry. `onChanged`: entries count again, so what stands about them elsewhere on the page is old. */
export function PaperChanges({ isShown, onChanged }: { isShown: boolean; onChanged(): void }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const read = useAnswer(orgId, (signal) => platform.call('companyMap.paperChanges', { params: { orgId } }, { signal }))
  usePeriodicRefresh(() => { if (isShown && !read.reading) read.again() }, REREAD_MS)
  const done = useDone()
  if (read.error !== null) return <NotRead error={read.error} reading={read.reading} onRetry={read.again} describe={changesProblem} />
  const { items, total } = read.value ?? { items: [], total: 0 }
  return (
    <div className="flex min-w-0 flex-col gap-4 empty:hidden" data-paper-changes={items.length}>
      {!read.value && <div data-answer-waits="" />}
      <DoneNote done={done} />
      {items.map((one) => <PaperCard key={one.paper} changes={one} onOld={read.again} onDone={(words) => { done.say(words); read.again(); onChanged() }} />)}
      {total > items.length && <p className="text-label-sm text-secondary" data-more-papers={total - items.length}>{t('companyMap.paperChanges.more', { count: total - items.length, number: formatNumber(total - items.length) })}</p>}
    </div>
  )
}

type PaperAnswer = { id: string; is: 'right' | 'again' }
export function PaperCard({ changes: of, onDone, onOld }: { changes: CompanyMapPaperChanges; onDone(words: string): void; onOld(): void }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const id = useId()
  const [isAll, setAll] = useState(false)
  const { busy, error, run } = useStep()
  const { paper, file, foundAt, changes, total, mark } = of
  const name = of.name === null ? t('companyMap.paper.closed') : apart(shortName(of.name))
  const hrefOf = usePaperHref(orgId)
  const href = file === null ? null : hrefOf(file)
  const press = (answers: PaperAnswer[]) => run(async () => {
    try {
      const came = await platform.call('companyMap.answerPaperChanges', { params: { orgId, paper }, body: { mark, answers } }, { idempotencyKey: createIdempotencyKey() })
      onDone(doneWords({ ...came, waiting: 0 }, name, t))
    } catch (refused) {
      if (changesProblem(refused).isOld) onOld()
      throw refused
    }
  })
  const again = changes.filter(({ answers }) => answers.includes('again')).map(({ id: one }): PaperAnswer => ({ id: one, is: 'again' }))
  const shown = isAll ? changes : changes.slice(0, FIRST)
  const left = total - shown.length
  return (
    <section aria-labelledby={id} className={`${CARD} @container flex flex-col gap-3 p-3 sm:p-4`} data-changes-of-paper={file ?? ''} data-changes={total}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3 id={id} className="flex min-w-0 items-start gap-2 text-label-lg font-semibold">
            <FileWarning aria-hidden="true" className="mt-1 size-4 shrink-0 text-info" />
            <span className="min-w-0 wrap-anywhere">{t('companyMap.changes.title', { source: name, day: dayOf(foundAt) })}</span>
          </h3>
          {href !== null && <ShellLink href={href} className={`${LINK} self-start pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center`} data-open-paper="">{t('companyMap.paper.open')}</ShellLink>}
        </div>
        {again.length > 1 && <PrimaryButton className={SMALL} disabled={busy} onClick={() => press(again)} data-all-again="">{t('companyMap.changes.allAgain')}</PrimaryButton>}
      </div>
      <Refused error={error} describe={changesProblem} />
      <table className="w-full min-w-0 text-label @max-[44rem]:block" aria-labelledby={id}>
        <ChangesHead />
        <tbody className="divide-y divide-border border-t border-border @max-[44rem]:block">
          {shown.map((change) => <Row key={change.id} change={change} busy={busy} isClosed={file === null} onPress={(is) => press([{ id: change.id, is }])} />)}
        </tbody>
      </table>
      {left > 0 && !isAll && changes.length > FIRST && <button type="button" className={`${LINK} self-start pointer-coarse:min-h-11`} onClick={() => setAll(true)} data-all-changes="">{t('companyMap.changes.all', { count: total, number: formatNumber(total) })}</button>}
      {left > 0 && isAll && <p className="text-label-sm text-secondary" data-more-changes={left}>{t('companyMap.changes.more', { count: left, number: formatNumber(left) })}</p>}
    </section>
  )
}

function Row({ change, busy, isClosed, onPress }: { change: CompanyMapPaperChange; busy: boolean; isClosed: boolean; onPress(is: PaperAnswer['is']): void }) {
  const { t } = useTranslation()
  const { slug } = useCurrentOrg()
  const id = useId()
  const { was, is, answers, state, code } = change
  const what = t(whatThePaperSays(change))
  const isBack = state === 'back'
  const isOfPaper = code === 'deleted' || code === 'replaced' || code === 'ended'
  // while several are asked about there is no list of them: their names stand here
  const way = change.hits.total === 1 || state !== 'asked' ? wayToHits(slug, change, outdatedEntries(slug)) : null
  return (
    <tr className="@max-[44rem]:block @max-[44rem]:py-2" data-change={change.id} data-change-state={state} data-change-code={code}>
      <td className={CELL} id={`${id}-what`}>
        <span className="wrap-anywhere">{what}</span>
        {was !== null && (
          <dl className="mt-1.5 flex min-w-0 flex-col gap-1.5 text-label-sm">
            <Said term={isBack || is === null ? null : t('companyMap.paperChanges.was')} said={was} name="was" />
            {is !== null && !isBack && <Said term={t('companyMap.paperChanges.is')} said={is} name="is" />}
          </dl>
        )}
      </td>
      <HitsCell change={change} />
      <td className={CELL}>
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          {answers.map((answer) => <SecondaryButton key={answer} className={SMALL} disabled={busy} aria-describedby={`${id}-what`} onClick={() => onPress(answer)} data-answer={answer}>{t(answer === 'again' ? 'companyMap.changes.again' : 'companyMap.changes.right')}</SecondaryButton>)}
          {way !== null && <ShellLink href={way} className={GO} aria-label={t('companyMap.changes.openFor', { what })} data-open-hits="">{t('companyMap.changes.open')}</ShellLink>}
        </span>
        {answers.length === 0 && <span className="mt-1 block text-label-sm text-secondary" data-others-decide="">{t(isClosed && !isOfPaper ? 'companyMap.paperChanges.othersDecide' : 'companyMap.changes.othersDecide')}</span>}
      </td>
    </tr>
  )
}

/** A sentence of the document, as it stands there. */
function Said({ term, said, name }: { term: string | null; said: string; name: 'was' | 'is' }) {
  const { t } = useTranslation()
  return (
    <div className="min-w-0 border-s-2 border-border ps-2.5" data-said={name}>
      <dt className={term === null ? 'sr-only' : 'text-secondary'}>{term ?? t('companyMap.paperChanges.sentence')}</dt>
      <dd className="m-0 wrap-anywhere"><bdi>{written(said)}</bdi></dd>
    </div>
  )
}
