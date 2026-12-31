/** The words of an entry in the list of all work (CLI-8): what its row and its card say. */
import type { TFunction } from 'i18next'
import type { WorkAsk, WorkItem, WorkOpenReason } from '@nexgile/shared/all-work/types'
import { formatMoney } from '@nexgile/shared/utils/currency'

const OPEN_WORDS: Record<WorkOpenReason, string> = {
  edit: 'allWork.open.edit', long: 'allWork.open.long', careful: 'allWork.open.careful', plan: 'allWork.open.plan', form: 'allWork.open.form',
  sign_in: 'allWork.open.signIn', folder: 'allWork.open.folder', budget: 'allWork.open.budget', setup: 'allWork.open.setup', other: 'allWork.open.other',
}

export const titleOf = (t: TFunction, item: WorkItem): string => item.title.trim() || t(item.kind === 'thread' ? 'allWork.untitledThread' : 'allWork.untitledChat')

/** What it asks, in one line. */
export function askWords(t: TFunction, ask: WorkAsk): string {
  if (ask.kind === 'question') return ask.text
  if (ask.kind === 'approve') return t(ask.does === 'run' ? 'allWork.ask.runThis' : 'allWork.ask.useThis', { text: ask.text })
  return t(OPEN_WORDS[ask.why])
}

/** The middle of a row: what it waits for, what it does, or what came of it. */
export function nowWords(t: TFunction, item: WorkItem): string {
  if (item.isWaiting && item.ask) return askWords(t, item.ask)
  if (item.state === 'works') return item.doing || t('allWork.state.works')
  if (item.state === 'queued') return t('allWork.state.queued')
  if (item.state === 'waits') return t('allWork.state.waits')
  if (item.pullRequest) return pullRequestWords(t, item.pullRequest)
  if (item.state === 'failed') return t('allWork.state.failed')
  return item.state === 'stopped' ? t('allWork.state.stopped') : ''
}

export function stateWords(t: TFunction, item: WorkItem): string {
  return t(item.isClosed ? 'allWork.state.closed' : `allWork.state.${item.isWaiting ? 'waits' : item.state}`)
}

export function pullRequestWords(t: TFunction, { number, state }: NonNullable<WorkItem['pullRequest']>): string {
  return state ? t(`allWork.pullRequest.${state}`, { number }) : `#${number}`
}

/** `~/billing`, `shop-demo`: where on its side it is. `isManyOrganisations`: the name of the organisation belongs to it. */
export function placeWords(item: WorkItem, isManyOrganisations: boolean): string[] {
  const { at, folder, repository } = item
  const place = at.side === 'computer' ? folder ?? at.workspaceName : at.workspaceName
  const name = repository?.split('/').pop()?.toLowerCase()
  const isNamed = !name || place.toLowerCase().includes(name)
  return [at.side === 'cloud' && isManyOrganisations ? at.orgName : null, place, isNamed ? null : repository].filter(part => part !== null)
}

const UNITS = [['day', 86_400_000], ['hour', 3_600_000], ['minute', 60_000]] as const
const ages = new Map<string, Intl.NumberFormat>()

/** `3 minutes`: how long it is as it is; the day itself after a month. Null under a minute. */
export function ageWords(changedAt: string, now: number, locale: string): string | null {
  const at = Date.parse(changedAt)
  const ms = now - at
  if (ms >= 31 * 86_400_000) return new Date(at).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' })
  const [unit, size] = UNITS.find(([, size]) => ms >= size) ?? []
  if (!unit) return null
  const key = `${locale}/${unit}`
  const format = ages.get(key) ?? new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'long' })
  ages.set(key, format)
  return format.format(Math.floor(ms / size))
}

/** Nothing for one that cost nothing; one that cost less than a cent says so. */
export function costWords(costUsd: number, locale: string): string {
  if (costUsd <= 0) return ''
  return costUsd < 0.01 ? `<${formatMoney(0.01, 'USD', { locale })}` : formatMoney(costUsd, 'USD', { locale })
}
