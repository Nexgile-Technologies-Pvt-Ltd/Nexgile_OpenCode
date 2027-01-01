/**
 * The numbers of the company map that a token may ask (USE-9, docs/cloud/company-map-as-code.md): a list of those that the person may ask themselves, with what each can be split by. By time a
 * token may always split them. What no token gets stands there too, with the reason, so that nobody looks for it. Loaded when the permission for it is ticked, and with the numbers of a token
 * that is there already (`TokenNumbersDialog`).
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { API_TOKEN_NUMBER_LIMITS, type ApiTokenNumberChoice, type CompanyMapNumberOffer } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { SecondaryButton, TextField } from '../../pages/page-parts'
import { LoadFailed } from '../../settings/components/LoadFailed'
import { SettingsTableSkeleton } from '../../settings/components/SettingsLoading'
import { useLoaded } from '../../settings/components/use-loaded'
import { useSettled } from '../../settings/components/use-settled'
import { platform } from '../../shell/platform'

export type ChosenNumbers = ReadonlyArray<Required<ApiTokenNumberChoice>>

/** Its fields, without those that give a line for each customer or person: no token gets them. */
export const splitsFor = ({ splits }: Pick<CompanyMapNumberOffer, 'splits'>): CompanyMapNumberOffer['splits'] => splits.filter(({ isPrivate }) => !isPrivate)
export const tickNumber = (chosen: ChosenNumbers, id: string, isOn: boolean): ChosenNumbers => (isOn ? [...chosen.filter(one => one.id !== id), { id, by: [] }] : chosen.filter(one => one.id !== id))
export const tickSplit = (chosen: ChosenNumbers, id: string, by: string, isOn: boolean): ChosenNumbers =>
  chosen.map(one => (one.id === id ? { id, by: isOn ? [...one.by.filter(other => other !== by), by] : one.by.filter(other => other !== by) } : one))

export interface NumberChoiceProps {
  orgId: string
  chosen: ChosenNumbers
  onChoose(chosen: ChosenNumbers): void
  /** What is wrong with the choice, in words. */
  error?: string | null
  /** The id of the field that the summary of what is missing leads to. */
  fieldId?: string
  busy?: boolean
}

export default function NumberChoice({ orgId, chosen, onChoose, error, fieldId, busy = false }: NumberChoiceProps) {
  const { t } = useTranslation()
  const ownId = useId()
  const id = fieldId ?? ownId
  const [text, setText] = useState('')
  const search = useSettled(text.trim().slice(0, 200), 250)
  const [more, setMore] = useState<{ search: string; numbers: CompanyMapNumberOffer[]; next: string | null } | null>(null)
  const [isMore, setIsMore] = useState(false)
  const running = useRef(false)
  const page = (after?: string) => platform.call('companyMapNumbers.list', { params: { orgId }, query: { search, limit: 50, ...(after !== undefined && { after }) } })
  const { state, reload } = useLoaded(`numbers:${orgId}:${search}`, () => page())
  const first = state.status === 'ready' ? state.data : null
  const others = more?.search === search ? more : null
  const numbers = first ? [...first.numbers, ...(others?.numbers ?? [])] : []
  const next = others ? others.next : (first?.next ?? null)
  // what is chosen stays in sight while somebody looks for another one
  const away = chosen.filter(({ id: one }) => !numbers.some(number => number.id === one))
  const isFull = chosen.length >= API_TOKEN_NUMBER_LIMITS.ofToken

  async function readMore() {
    if (running.current || next === null) return
    running.current = true
    setIsMore(true)
    try {
      const answer = await page(next)
      setMore({ search, numbers: [...(others?.numbers ?? []), ...answer.numbers], next: answer.next })
    } catch {
      // the button stays, and the next press tries it again
    } finally {
      running.current = false
      setIsMore(false)
    }
  }

  return (
    <fieldset disabled={busy} className="flex min-w-0 flex-col gap-3" aria-describedby={error ? `${id}-error` : undefined} data-token-numbers="">
      <legend className="mb-1 w-full">
        <span className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-label font-semibold">{t('web.apiTokens.numbers.legend')}</span>
          <span className="text-label-sm tabular-nums text-secondary" data-token-numbers-count={chosen.length}>{t('web.apiTokens.create.selected', { count: chosen.length })}</span>
        </span>
      </legend>
      <p className="text-label-sm text-secondary">{t('web.apiTokens.numbers.intro')}</p>
      {error && <p id={`${id}-error`} className="text-label-sm text-destructive" data-token-numbers-error="">{error}</p>}
      <TextField id={id} type="search" label={t('web.apiTokens.numbers.search')} value={text} maxLength={200} autoComplete="off" spellCheck={false} onChange={event => setText(event.target.value)} className="min-h-10 w-full min-w-0 rounded-lg" data-token-numbers-search="" />
      {away.length > 0 && state.status !== 'loading' && (
        <ul className="flex min-w-0 flex-wrap gap-2" aria-label={t('web.apiTokens.numbers.chosen')}>
          {away.map(one => (
            <li key={one.id} className="flex min-w-0 items-center gap-2 rounded-md bg-accent-tint px-2 py-1 text-label-sm">
              <code className="min-w-0 font-mono wrap-anywhere">{one.id}</code>
              <button type="button" onClick={() => onChoose(tickNumber(chosen, one.id, false))} aria-label={t('web.apiTokens.numbers.takeOutOf', { name: one.id })} className="rounded-sm font-medium text-accent underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-token-number-out={one.id}>
                {t('web.apiTokens.numbers.takeOut')}
              </button>
            </li>
          ))}
        </ul>
      )}
      {state.status === 'loading' && <SettingsTableSkeleton />}
      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} />}
      {first && numbers.length === 0 && <p role="status" className="text-label-sm text-secondary" data-token-numbers-none="">{t(search === '' ? 'web.apiTokens.numbers.none' : 'web.apiTokens.numbers.noHit')}</p>}
      {numbers.length > 0 && (
        <div className="divide-y divide-border rounded-lg border border-border">
          {numbers.map(number => (
            <NumberRow key={number.id} number={number} chosen={chosen.find(one => one.id === number.id) ?? null} isFull={isFull} id={`${id}-${number.id}`} onTick={isOn => onChoose(tickNumber(chosen, number.id, isOn))} onSplit={(by, isOn) => onChoose(tickSplit(chosen, number.id, by, isOn))} />
          ))}
        </div>
      )}
      {next !== null && <SecondaryButton onClick={() => void readMore()} disabled={isMore} aria-busy={isMore} className="self-start" data-token-numbers-more="">{t('web.apiTokens.numbers.more')}</SecondaryButton>}
    </fieldset>
  )
}

const BOX = 'mt-0.5 size-4 shrink-0 accent-accent-solid focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2'

/** "Refunds" that are counted in refunds: the title says it. */
const isInTitle = ({ title, unit }: Pick<CompanyMapNumberOffer, 'title' | 'unit'>): boolean => unit !== null && title.toLowerCase().includes(unit.toLowerCase())
export function NumberRow({ number, chosen, isFull, id, onTick, onSplit }: {
  number: CompanyMapNumberOffer
  chosen: ChosenNumbers[number] | null
  isFull: boolean
  id: string
  onTick(isOn: boolean): void
  onSplit(by: string, isOn: boolean): void
}) {
  const { t } = useTranslation()
  const isClosed = number.noToken !== null
  const isOff = chosen === null && (isClosed || isFull)
  const splits = splitsFor(number)
  return (
    <div className={`flex min-w-0 flex-col gap-2 p-2 text-label-sm ${chosen === null ? '' : 'bg-accent-tint'}`} data-token-number={number.id}>
      <label htmlFor={id} className={`flex min-w-0 items-start gap-2.5 rounded-md p-1 ${isOff ? 'cursor-not-allowed text-secondary' : 'cursor-pointer'}`}>
        <input id={id} type="checkbox" className={BOX} disabled={isOff} checked={chosen !== null} aria-labelledby={`${id}-name`} aria-describedby={`${id}-more`} onChange={event => onTick(event.target.checked)} data-token-number-box="" />
        <span className="min-w-0 flex-1 wrap-anywhere">
          <span id={`${id}-name`} className="font-medium">
            <span dir="auto">{number.title}</span>{number.unit !== null && !isInTitle(number) && <span className="text-secondary"> {number.unit}</span>}
          </span>
          <span id={`${id}-more`} className="mt-0.5 block text-secondary">
            <code className="font-mono text-caption">{number.id}</code>
            {number.description !== null && <span dir="auto" className="block">{number.description}</span>}
            {isClosed && <span className="block text-foreground" data-token-number-closed="">{number.noToken}</span>}
          </span>
        </span>
      </label>
      {chosen !== null && (
        <fieldset className="ms-7 flex min-w-0 flex-col gap-1" data-token-number-splits="">
          <legend className="mb-1 text-secondary">{t(number.noDays === null ? 'web.apiTokens.numbers.splitsAndTime' : 'web.apiTokens.numbers.splits')}</legend>
          {splits.length === 0 && <p className="text-secondary">{t('web.apiTokens.numbers.noSplits')}</p>}
          <div className="flex min-w-0 flex-wrap gap-x-4 gap-y-1">
            {splits.map(({ by, title, way }) => (
              <label key={by} htmlFor={`${id}-${by}`} className="flex min-h-6 min-w-0 cursor-pointer items-start gap-2">
                <input id={`${id}-${by}`} type="checkbox" className={BOX} checked={chosen.by.includes(by)} disabled={!chosen.by.includes(by) && chosen.by.length >= API_TOKEN_NUMBER_LIMITS.splitsOfToken} onChange={event => onSplit(by, event.target.checked)} data-token-number-split={by} />
                <span dir="auto" className="min-w-0 wrap-anywhere">{title}{way.length > 0 && <span className="text-secondary" data-token-number-way="">{` ${t('web.apiTokens.numbers.over', { way: formatList(way) })}`}</span>}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
    </div>
  )
}
