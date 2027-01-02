/**
 * "Use the number of the map" (USE-3, docs/cloud/data-questions.md): a page that counts in the SQL of one database gets a number of the company map in its place. Nobody takes it without having seen
 * it: it is tried first, beside the number that the page has now, and what is tried changes nothing.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { type CompanyMapNumberOffer, type CompanyMapNumberUnit, DATA_PAGE_PERIODS, type DataAnswerCard as Card, type DataNoAnswer, type DataPage, type DataPagePeriod } from '@nexgile/platform-client'
import { noteInWords } from '@nexgile/shared/databases/answer-notes'
import { numberInWords, unitBeside } from '@nexgile/shared/databases/answer-words'
import { ANSWER_BUTTON_STRONG, DataAnswerCard } from '@nexgile/ui/data-answer'
import { activeLanguage, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { shortName } from '../../shell/display'
import { FIELD, LABEL } from '../looks'
import { useAnswer } from '../use-answer'
import { useStep } from '../use-step'
import type { KeptPlace } from './kept'
import { NoNumber, Refusal } from './kept-parts'
import { NotRead } from './parts'
import { dataProblem } from './words'

const UNITS = ['day', 'week', 'month', 'quarter', 'year'] as const satisfies readonly CompanyMapNumberUnit[]
export interface NumberChoice { during: DataPagePeriod | null; by: string | null }

const LINES: ReadonlyArray<[RegExp, CompanyMapNumberUnit]> = [[/^\d{4}-\d\d$/, 'month'], [/^\d{4}[- ]Q[1-4]$/i, 'quarter'], [/^\d{4}$/, 'year'], [/^\d{4}-\d\d-\d\d/, 'day']]
/** What the page shows now, as far as it can be read: the days that it names, and a line for each month where it has one. */
export function choiceOf({ title, look, kept }: Pick<DataPage, 'title' | 'look' | 'kept'>): NumberChoice {
  const labels = kept?.points?.labels ?? []
  const by = labels.length > 1 ? (LINES.find(([form]) => labels.every((label) => form.test(label)))?.[1] ?? null) : null
  const said = [look.period, title, look.question].join('\n').toLowerCase()
  return { during: DATA_PAGE_PERIODS.find((one) => said.includes(one)) ?? (by === null || by === 'day' ? 'last month' : 'last 12 months'), by }
}
/** What of a choice this number has. */
export const fitting = ({ noDays, splits }: Pick<CompanyMapNumberOffer, 'noDays' | 'splits'>, { during, by }: NumberChoice): NumberChoice => {
  const isTime = (UNITS as readonly (string | null)[]).includes(by)
  return { during: noDays === null ? during : null, by: isTime ? (noDays === null ? by : null) : splits.some((one) => one.by === by && !one.isPrivate) ? by : null }
}

export function UseNumberDialog({ place: { client, orgId }, page, onSaved, onOld, onClose }: { place: KeptPlace; page: DataPage; onSaved(page: DataPage): void; onOld(): void; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  // the page can be read again below, and then it has none any more
  const [named] = useState(() => page.mapNumbers ?? [])
  const [number, setNumber] = useState(named[0]?.id ?? '')
  const [wanted, setWanted] = useState(() => choiceOf(page))
  const [tried, setTried] = useState<Card | null>(null)
  const trying = useStep()
  const taking = useStep()
  const isBusy = trying.busy || taking.busy
  const offers = useAnswer(`${orgId}|${number}`, async (signal) => {
    const { numbers } = await client.call('companyMapNumbers.list', { params: { orgId }, query: { id: number } }, { signal })
    return { offer: numbers.find((one) => one.id === number) ?? null }
  })
  const offer = offers.isOther ? null : (offers.value?.offer ?? null)
  const choice = offer && fitting(offer, wanted)
  /** Another question: what was tried says nothing about it. */
  const another = (step: () => void): void => { step(); setTried(null); trying.clear(); taking.clear() }
  const ask = async (keep: boolean): Promise<{ page: DataPage; card: Card }> => {
    try {
      const { page: now, card, no } = await client.call('data.useNumber', { params: { orgId, pageId: page.id }, body: { expectedVersion: page.version, number, ...choice!, keep } })
      if (card === null) throw new NoNumber(no as DataNoAnswer)
      return { page: now, card }
    } catch (refused) {
      const { isOld, gone } = dataProblem(refused)
      if (isOld && !gone) onOld()
      throw refused
    }
  }
  const tryIt = () => { if (choice) { taking.clear(); trying.run(async () => setTried((await ask(false)).card)) } }
  const take = () => { if (tried) taking.run(async () => onSaved((await ask(true)).page)); else tryIt() }
  const { kept, othersSchedules, mySchedules } = page
  const schedules = othersSchedules + mySchedules.length
  const before = kept?.value == null ? null : [numberInWords(kept.value, kept.unit, activeLanguage()), unitBeside(kept.unit, activeLanguage())].filter(Boolean).join(' ')
  const fields = offer?.splits.filter(({ isPrivate }) => !isPrivate) ?? []
  return (
    <SettingsDialog
      name="data-use-number" wide scrollBody title={t('web.data.number.title')} description={<p>{t('web.data.number.about')}</p>} busy={isBusy} onClose={onClose} onSubmit={take}
      actions={<><SecondaryButton onClick={onClose} disabled={isBusy}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={isBusy || tried === null} data-take-number="">{t(taking.busy ? 'web.data.clock.saving' : 'web.data.number.take')}</PrimaryButton></>}
    >
      <div className="flex min-w-0 flex-col gap-4">
        {named.length > 1 ? (
          <label className="flex min-w-0 flex-col gap-1.5"><span className={LABEL}>{t('web.data.number.which')}</span>
            <select value={number} disabled={isBusy} onChange={({ target }) => another(() => setNumber(target.value))} className={`${FIELD} h-9 w-full max-sm:h-11`} data-number="">{named.map((one) => <option key={one.id} value={one.id}>{one.title}</option>)}</select>
          </label>
        ) : <p className="text-label font-medium wrap-anywhere" dir="auto" data-number="">{named[0]?.title}</p>}
        {offer?.description && <p className="-mt-2 text-label-sm text-secondary wrap-anywhere" dir="auto">{offer.description}</p>}
        {offers.error !== null ? <NotRead error={offers.error} reading={offers.reading} onRetry={offers.again} /> : offer === null && (offers.reading ? <p role="status" className="text-label-sm text-secondary">{t('web.data.reading')}</p> : <p role="status" className="text-label-sm" data-number-gone="">{t('web.data.number.gone')}</p>)}
        {offer && choice && (
          <div className="flex min-w-0 flex-wrap items-end gap-3">
            {offer.noDays === null && (
              <label className="flex min-w-0 flex-1 basis-44 flex-col gap-1.5"><span className={LABEL}>{t('web.data.number.during')}</span>
                <select value={choice.during ?? ''} disabled={isBusy} onChange={({ target }) => another(() => setWanted({ ...wanted, during: (target.value || null) as DataPagePeriod | null }))} className={`${FIELD} h-9 w-full max-sm:h-11`} data-during="">
                  {DATA_PAGE_PERIODS.map((one) => <option key={one} value={one}>{t(`web.data.number.days.${one.replaceAll(' ', '_')}`)}</option>)}
                  <option value="">{t('web.data.number.allDays')}</option>
                </select>
              </label>
            )}
            <label className="flex min-w-0 flex-1 basis-44 flex-col gap-1.5"><span className={LABEL}>{t('web.data.number.by')}</span>
              <select value={choice.by ?? ''} disabled={isBusy} onChange={({ target }) => another(() => setWanted({ ...wanted, by: target.value || null }))} className={`${FIELD} h-9 w-full max-sm:h-11`} data-by="">
                <option value="">{t('web.data.number.oneNumber')}</option>
                {offer.noDays === null && UNITS.map((unit) => <option key={unit} value={unit}>{t(`web.data.number.unit.${unit}`)}</option>)}
                {fields.map((one) => <option key={one.by} value={one.by}>{one.title}</option>)}
              </select>
            </label>
            <button type="button" className={`${ANSWER_BUTTON_STRONG} h-9 max-sm:h-11`} disabled={isBusy} onClick={tryIt} data-try-number="">{t(trying.busy ? 'web.data.number.trying' : 'web.data.number.try')}</button>
            {offer.noDays !== null && <p className="basis-full text-label-sm text-secondary wrap-anywhere" dir="auto" data-no-days="">{noteInWords(offer.noDays, activeLanguage(), (key, values) => t(key, values))}</p>}
          </div>
        )}
        <div role="status" data-press-result="" className="text-label-sm empty:hidden" data-page-says="">{tried !== null && (before === null ? t('web.data.number.tried') : t('web.data.number.triedBeside', { value: before }))}</div>
        {tried !== null && <DataAnswerCard card={tried} hasTitle isStatementClosed />}
        {tried !== null && (
          <p className="text-label-sm text-secondary" data-number-then="">
            {t('web.data.number.then')}{schedules > 0 && ` ${t('web.data.number.schedules', { count: schedules, number: formatNumber(schedules) })}`}
          </p>
        )}
        <Refusal error={trying.error ?? taking.error} />
      </div>
    </SettingsDialog>
  )
}

/** On the page, for whoever may change it: the map has a number for what it is about. */
export function MapHasNumber({ numbers, onUse }: { numbers: NonNullable<DataPage['mapNumbers']>; onUse(): void }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-md bg-info-tint px-3 py-2 text-label" data-map-numbers={numbers.length}>
      <p dir="auto" className="min-w-0 flex-1 basis-56 text-info wrap-anywhere">{t('web.data.number.offer', { count: numbers.length, title: shortName(numbers[0]!.title) })}</p>
      <button type="button" className={ANSWER_BUTTON_STRONG} aria-haspopup="dialog" onClick={onUse} data-use-number="">{t('web.data.number.use')}</button>
    </div>
  )
}
