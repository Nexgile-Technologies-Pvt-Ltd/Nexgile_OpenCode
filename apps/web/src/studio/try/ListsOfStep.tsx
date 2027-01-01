/** In which form a model got the lists of a step, what that saved, and whether its answers came in the short form (STP-4, docs/agents/short-lists.md). */
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { PackageModel } from '@nexgile/agent-spec/files'
import type { TryLists } from '@nexgile/agent-spec/studio-link'
import { formatNumber, formatPercent } from '../../format'
import { dollars } from '../runtimes/runtime-words'

/** A step can read a hundred lists. Those from which the most was saved are named. */
const MOST_NAMED = 3
/** With "by itself", a list needs more rows than this. */
const FEW_ROWS = 10

const titleIn = (entries: Readonly<Record<string, { title: string }>>, id: string): string => (Object.hasOwn(entries, id) ? entries[id]!.title : id)
/** What a list is, in the words of the package. A Runtime that is newer than this page may name something else: then its own word is shown. */
function nameOfList(t: TFunction, model: PackageModel, source: string): string {
  if (source === 'input') return t('studio.try.lists.input')
  if (source === 'memory') return t('studio.try.lists.memory')
  const [, kind, id = ''] = /^(\w+) (.+)$/s.exec(source) ?? []
  const entries = { read: model.reads, action: model.actions, helper: model.agents, object: model.objects, rule: model.rules }
  return kind !== undefined && Object.hasOwn(entries, kind) ? titleIn(entries[kind as keyof typeof entries], id) : source
}

export function listLines(t: TFunction, model: PackageModel, { sent, saved, answers }: TryLists): string[] {
  const byWorth = [...sent].sort((one, other) => (other.asJson - other.tokens) - (one.asJson - one.tokens))
  const lines = byWorth.slice(0, MOST_NAMED).map(({ source, form, rows, tokens, asJson }) => {
    const words = { count: rows, rows: formatNumber(rows), name: nameOfList(t, model, source), tokens: formatNumber(tokens), json: formatNumber(asJson) }
    if (form === 'table') return t('studio.try.lists.table', { ...words, less: formatPercent(100 - (100 * tokens) / Math.max(asJson, 1)) })
    return `${t('studio.try.lists.json', words)} ${t(rows > FEW_ROWS ? 'studio.try.lists.longer' : 'studio.try.lists.few')}`
  })
  if (sent.length > MOST_NAMED) lines.push(t('studio.try.lists.more', { count: sent.length - MOST_NAMED }))
  if (saved.tokens > 0) {
    const words = { count: saved.calls, tokens: formatNumber(saved.tokens) }
    lines.push(saved.usd === null ? t('studio.try.lists.saved', words) : t('studio.try.lists.savedMoney', { ...words, money: dollars(saved.usd) }))
  }
  const [read, broken] = [answers.findLast(({ isRead }) => isRead), answers.filter(({ isRead }) => !isRead).length]
  if (broken > 0) lines.push(t('studio.try.lists.broken', { count: broken }))
  if (read) lines.push(t('studio.try.lists.answer', { count: read.rows, rows: formatNumber(read.rows) }))
  return lines
}

export function ListsOfStep({ lists, model }: { lists: TryLists; model: PackageModel }) {
  const { t } = useTranslation()
  const lines = listLines(t, model, lists)
  if (lines.length === 0) return null
  return (
    <ul className="flex min-w-0 flex-col gap-1 text-secondary" aria-label={t('studio.try.lists.title')} data-step-lists={lists.saved.tokens}>
      {lines.map((line, at) => <li key={at} dir="auto" className="wrap-anywhere">{line}</li>)}
    </ul>
  )
}
