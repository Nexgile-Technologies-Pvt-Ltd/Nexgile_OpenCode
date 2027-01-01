/** The words of a look back (WIS-6): how long, how much, what was good, and the lines that the program made itself, in the reader's language. */
import { useMemo } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { permissionToolName } from '@nexgile/ui'
import { SIDE_SERVICE_NAMES } from '@nexgile/protocol/side-services'
import type { Proposal } from '@nexgile/shared/look-back'
import type { Detour, GoodFact, LookBackTarget, StretchKind } from '@nexgile/shared/look-back/types'

const MINUTE = 60_000

/** "40 sec", "14 min", "1 hr, 20 min" */
export function durationWords(ms: number, language: string | undefined): string {
  const unit = (value: number, unit: 'second' | 'minute' | 'hour') => new Intl.NumberFormat(language, { style: 'unit', unit, unitDisplay: 'short' }).format(value)
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return unit(ms > 0 ? Math.max(1, seconds) : 0, 'second')
  const minutes = Math.round(ms / MINUTE)
  if (minutes < 60) return unit(minutes, 'minute')
  const parts = [unit(Math.floor(minutes / 60), 'hour'), ...(minutes % 60 ? [unit(minutes % 60, 'minute')] : [])]
  return new Intl.ListFormat(language, { type: 'unit', style: 'short' }).format(parts)
}

/** "$1.32"; with a part of a cent under a dollar ("$0.0150"), as Usage writes it. `isLong`: "1.32 US dollars". */
export function moneyWords(usd: number, language: string | undefined, isLong = false): string {
  const digits = usd > 0 && usd < 1 && Math.abs(usd * 100 - Math.round(usd * 100)) > 1e-9 ? 4 : 2
  return new Intl.NumberFormat(language, { style: 'currency', currency: 'USD', currencyDisplay: isLong ? 'name' : 'narrowSymbol', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(usd)
}

export interface LookBackSays {
  duration(ms: number): string
  money(usd: number, isLong?: boolean): string
}
export function useSays(): LookBackSays {
  const { i18n } = useTranslation()
  const language = i18n.resolvedLanguage
  return useMemo(() => ({ duration: ms => durationWords(ms, language), money: (usd, isLong) => moneyWords(usd, language, isLong) }), [language])
}

/** What a part of the time was spent on. */
export const stretchName = (kind: StretchKind, t: TFunction): string => t(({
  read: 'lookBack.does.read', write: 'lookBack.does.write', run: 'lookBack.does.run', answer: 'lookBack.does.answer', again: 'lookBack.does.again', wait: 'lookBack.does.wait',
} as const)[kind])

export const goodWords = (fact: GoodFact, t: TFunction): string => {
  switch (fact.kind) {
    case 'merged': return t('lookBack.good.merged')
    case 'test_first': return t('lookBack.good.testFirst')
    case 'tests_passed': return t('lookBack.good.testsPassed', { count: fact.total })
    case 'small_change': return t('lookBack.good.smallChange', { count: fact.added + fact.removed })
    case 'straight': return t('lookBack.good.straight')
  }
}

/** What a step used and what for, in one line: the names of the app's own tools are said in words. */
export const usedWords = ({ tool, text }: { tool?: string; text: string }): string => [tool && permissionToolName(tool), text].filter(Boolean).join(' ')

/** What stands between backticks in a text of ours: a command with backticks of its own gets a second pair, as in Markdown. */
const asCode = (text: string): string => (text.includes('`') ? `\` ${text} \`` : text)

export const detourWords = (detour: Detour, t: TFunction): string => t('lookBack.detourSays', { command: asCode(usedWords(detour)), count: detour.times })

/** What will stand there after a yes, as the person reads it. */
export function proposalWords({ text, line, service, packages, part }: Pick<Proposal, 'text' | 'line' | 'service' | 'packages' | 'part'>, t: TFunction): string {
  if (line?.says === 'run_first') return t('lookBack.line.runFirst', { command: line.command, first: line.first })
  if (line) return t('lookBack.line.needsService', { command: line.command, service: SIDE_SERVICE_NAMES[line.service] })
  if (service) return t('lookBack.line.startService', { service: SIDE_SERVICE_NAMES[service] })
  if (packages) return t('lookBack.line.install', { names: packages.join(', ') })
  if (part) return askWords(part, t)
  return text
}
const askWords = (part: NonNullable<Proposal['part']>, t: TFunction): string => t(({
  repository: 'lookBack.line.askRepository', problem: 'lookBack.line.askProblem', result: 'lookBack.line.askResult', place: 'lookBack.line.askPlace', check: 'lookBack.line.askCheck',
} as const)[part])

export const proposalName = (kind: Proposal['kind'], t: TFunction): string => t(({
  instructions: 'lookBack.kinds.instructions', environment: 'lookBack.kinds.environment', memory: 'lookBack.kinds.memory',
  skill: 'lookBack.kinds.skill', rule: 'lookBack.kinds.rule', ask: 'lookBack.kinds.ask',
} as const)[kind])

/** Where it goes to. */
export const targetWords = (target: LookBackTarget, isWorkstream: boolean, t: TFunction): string => t(target === 'memory' && isWorkstream ? 'lookBack.goes.workstreamMemory' : ({
  workstream: 'lookBack.goes.workstream', folder: 'lookBack.goes.folder', memory: 'lookBack.goes.memory', skill: 'lookBack.goes.skill',
  rule: 'lookBack.goes.rule', service: 'lookBack.goes.service', packages: 'lookBack.goes.packages', ask: 'lookBack.goes.ask',
} as const)[target])
