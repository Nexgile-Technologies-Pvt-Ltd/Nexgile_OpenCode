/** What a connected Runtime said about itself, in words (STU-12). It sends kinds and ids only, so the words are made here. */
import type { TFunction } from 'i18next'
import type { StudioRuntime, StudioRuntimeState } from '@nexgile/platform-client'
import { activeLanguage, formatDateTime, formatRelative, numberFormat } from '../../format'

export const STATES: Readonly<Record<StudioRuntimeState, string>> = {
  waiting: 'studio.runtimes.state.waiting',
  connected: 'studio.runtimes.state.connected',
  silent: 'studio.runtimes.state.silent',
  taken_back: 'studio.runtimes.state.takenBack',
}

/** What the state means now, and what to do. */
export function stateLine(t: TFunction, { state, codeExpiresAt, lastSeenAt, pairedAt, takenBackAt }: StudioRuntime, now: number): string {
  switch (state) {
    case 'waiting': return codeExpiresAt ? t('studio.runtimes.line.codeUntil', { time: formatDateTime(codeExpiresAt) }) : t('studio.runtimes.line.codeOver')
    case 'connected': return t('studio.runtimes.line.lastContact', { when: formatRelative(lastSeenAt ?? pairedAt!, now) })
    case 'silent': return lastSeenAt ? t('studio.runtimes.line.silentSince', { time: formatDateTime(lastSeenAt) }) : t('studio.runtimes.line.neverHeard')
    case 'taken_back': return t('studio.runtimes.line.takenBack', { time: formatDateTime(takenBackAt!) })
  }
}

/** "The clock of its server is 10 minutes behind." Null as long as it is right. */
export function clockLine(t: TFunction, behindMs: number | null): string | null {
  if (behindMs === null) return null
  const count = Math.max(1, Math.round(Math.abs(behindMs) / 60_000))
  return behindMs > 0 ? t('studio.runtimes.clock.behind', { count }) : t('studio.runtimes.clock.ahead', { count })
}

/** The kinds that the Runtime has, in the same words as in its Console. A newer one may have others: they are shown with their code. */
const TROUBLES: Readonly<Record<string, string>> = {
  'a2a.agent_gone': 'studio.runtimes.trouble.a2a.agent_gone',
  'action.in_turns': 'studio.runtimes.trouble.action.in_turns',
  'agent.silent': 'studio.runtimes.trouble.agent.silent',
  'alert.agent_gone': 'studio.runtimes.trouble.alert.agent_gone',
  'alert.not_sent': 'studio.runtimes.trouble.alert.not_sent',
  'alert.subject_gone': 'studio.runtimes.trouble.alert.subject_gone',
  'area.recovering': 'studio.runtimes.trouble.area.recovering',
  'bases.nobody': 'studio.runtimes.trouble.bases.nobody',
  'budget.agent_gone': 'studio.runtimes.trouble.budget.agent_gone',
  'budget.near': 'studio.runtimes.trouble.budget.near',
  'budget.used_up': 'studio.runtimes.trouble.budget.used_up',
  'channel.agent_gone': 'studio.runtimes.trouble.channel.agent_gone',
  'case.came_too_often': 'studio.runtimes.trouble.case.came_too_often',
  'channel.button_changed': 'studio.runtimes.trouble.channel.button_changed',
  'channel.certificate_ends': 'studio.runtimes.trouble.channel.certificate_ends',
  'channel.file_not_read': 'studio.runtimes.trouble.channel.file_not_read',
  'channel.login': 'studio.runtimes.trouble.channel.login',
  'channel.not_answered': 'studio.runtimes.trouble.channel.not_answered',
  'channel.not_sent': 'studio.runtimes.trouble.channel.not_sent',
  'channel.refused': 'studio.runtimes.trouble.channel.refused',
  'channel.thread_not_read': 'studio.runtimes.trouble.channel.thread_not_read',
  'check.away': 'studio.runtimes.trouble.check.away',
  'connection.account': 'studio.runtimes.trouble.connection.account',
  'connection.certificate_ends': 'studio.runtimes.trouble.connection.certificate_ends',
  'connection.changed': 'studio.runtimes.trouble.connection.changed',
  'connection.day_used_up': 'studio.runtimes.trouble.connection.day_used_up',
  'connection.refused': 'studio.runtimes.trouble.connection.refused',
  'connection.secret_ends': 'studio.runtimes.trouble.connection.secret_ends',
  'connection.share_nearly_used_up': 'studio.runtimes.trouble.connection.share_nearly_used_up',
  'connection.share_used_up': 'studio.runtimes.trouble.connection.share_used_up',
  'content.harm': 'studio.runtimes.trouble.content.harm',
  'content.rule': 'studio.runtimes.trouble.content.rule',
  'danger.may_have_come': 'studio.runtimes.trouble.danger.may_have_come',
  'event.refused': 'studio.runtimes.trouble.event.refused',
  'event_address.certificate_ends': 'studio.runtimes.trouble.event_address.certificate_ends',
  'event_address.workflow_gone': 'studio.runtimes.trouble.event_address.workflow_gone',
  'files.office_away': 'studio.runtimes.trouble.files.office_away',
  'files.not_deleted': 'studio.runtimes.trouble.files.not_deleted',
  'files.scanner_away': 'studio.runtimes.trouble.files.scanner_away',
  'files.space': 'studio.runtimes.trouble.files.space',
  'files.virus': 'studio.runtimes.trouble.files.virus',
  'identity.ends_soon': 'studio.runtimes.trouble.identity.ends_soon',
  'identity.shared_account': 'studio.runtimes.trouble.identity.shared_account',
  'identity.sponsor_gone': 'studio.runtimes.trouble.identity.sponsor_gone',
  'key.ends_soon': 'studio.runtimes.trouble.key.ends_soon',
  'mail.not_reached': 'studio.runtimes.trouble.mail.not_reached',
  'mail.not_sent': 'studio.runtimes.trouble.mail.not_sent',
  'map.ends_soon': 'studio.runtimes.trouble.map.ends_soon',
  'map.no_look': 'studio.runtimes.trouble.map.no_look',
  'map.nobody': 'studio.runtimes.trouble.map.nobody',
  'map.stopped': 'studio.runtimes.trouble.map.stopped',
  'map.unclear': 'studio.runtimes.trouble.map.unclear',
  'memory.service_away': 'studio.runtimes.trouble.memory.service_away',
  'memory.service_changed': 'studio.runtimes.trouble.memory.service_changed',
  'memory.service_keeps': 'studio.runtimes.trouble.memory.service_keeps',
  'model.away': 'studio.runtimes.trouble.model.away',
  'model.certificate_ends': 'studio.runtimes.trouble.model.certificate_ends',
  'model.ends_soon': 'studio.runtimes.trouble.model.ends_soon',
  'model.model_gone': 'studio.runtimes.trouble.model.model_gone',
  'model.no_pictures': 'studio.runtimes.trouble.model.no_pictures',
  'model.no_price': 'studio.runtimes.trouble.model.no_price',
  'model.not_allowed': 'studio.runtimes.trouble.model.not_allowed',
  'model.not_for_agent': 'studio.runtimes.trouble.model.not_for_agent',
  'model.not_set_up': 'studio.runtimes.trouble.model.not_set_up',
  'model.not_tested': 'studio.runtimes.trouble.model.not_tested',
  'model.other_version': 'studio.runtimes.trouble.model.other_version',
  'model.takes_turns': 'studio.runtimes.trouble.model.takes_turns',
  'outside.closed': 'studio.runtimes.trouble.outside.closed',
  'outside.not_asked': 'studio.runtimes.trouble.outside.not_asked',
  'outside.not_delivered': 'studio.runtimes.trouble.outside.not_delivered',
  'pages.nobody': 'studio.runtimes.trouble.pages.nobody',
  'public.agent_gone': 'studio.runtimes.trouble.public.agent_gone',
  'quality.agent_gone': 'studio.runtimes.trouble.quality.agent_gone',
  'quality.fell': 'studio.runtimes.trouble.quality.fell',
  'quality.low': 'studio.runtimes.trouble.quality.low',
  'record.not_kept': 'studio.runtimes.trouble.record.not_kept',
  'record.wrong': 'studio.runtimes.trouble.record.wrong',
  'release.key_ends_soon': 'studio.runtimes.trouble.release.key_ends_soon',
  'release.lacks': 'studio.runtimes.trouble.release.lacks',
  'release.refused': 'studio.runtimes.trouble.release.refused',
  'release.revoked': 'studio.runtimes.trouble.release.revoked',
  'release.taken_back': 'studio.runtimes.trouble.release.taken_back',
  'release.tests': 'studio.runtimes.trouble.release.tests',
  'report.not_sent': 'studio.runtimes.trouble.report.not_sent',
  'request.may_have_come': 'studio.runtimes.trouble.request.may_have_come',
  'request.person_wanted': 'studio.runtimes.trouble.request.person_wanted',
  'request.somebody_died': 'studio.runtimes.trouble.request.somebody_died',
  'rules.not_held': 'studio.runtimes.trouble.rules.not_held',
  'rules.not_taken': 'studio.runtimes.trouble.rules.not_taken',
  'schedule.no_connection': 'studio.runtimes.trouble.schedule.no_connection',
  'schedule.same_case': 'studio.runtimes.trouble.schedule.same_case',
  'schedule.workflow_gone': 'studio.runtimes.trouble.schedule.workflow_gone',
  'search.left_out': 'studio.runtimes.trouble.search.left_out',
  'search.model_away': 'studio.runtimes.trouble.search.model_away',
  'facts.graph_away': 'studio.runtimes.trouble.facts.graph_away',
  'facts.graph_changed': 'studio.runtimes.trouble.facts.graph_changed',
  'facts.graph_left': 'studio.runtimes.trouble.facts.graph_left',
  'index.own_away': 'studio.runtimes.trouble.index.own_away',
  'index.own_left': 'studio.runtimes.trouble.index.own_left',
  'search.no_index': 'studio.runtimes.trouble.search.no_index',
  'search.no_model': 'studio.runtimes.trouble.search.no_model',
  'search.no_pgvector': 'studio.runtimes.trouble.search.no_pgvector',
  'secret.line_break': 'studio.runtimes.trouble.secret.line_break',
  'secret.new_refused': 'studio.runtimes.trouble.secret.new_refused',
  'secret.renew_soon': 'studio.runtimes.trouble.secret.renew_soon',
  'secret.unreadable': 'studio.runtimes.trouble.secret.unreadable',
  'settings.ends_soon': 'studio.runtimes.trouble.settings.ends_soon',
  'start.changed': 'studio.runtimes.trouble.start.changed',
  'start.in_circles': 'studio.runtimes.trouble.start.in_circles',
  'start.not_asked': 'studio.runtimes.trouble.start.not_asked',
  'start.not_told': 'studio.runtimes.trouble.start.not_told',
  'start.one_sender': 'studio.runtimes.trouble.start.one_sender',
  'start.refused': 'studio.runtimes.trouble.start.refused',
  'studio.clock': 'studio.runtimes.trouble.studio.clock',
  'studio.refused': 'studio.runtimes.trouble.studio.refused',
  'telemetry.away': 'studio.runtimes.trouble.telemetry.away',
  'tools.changed': 'studio.runtimes.trouble.tools.changed',
  'tools.no_look': 'studio.runtimes.trouble.tools.no_look',
  'tries.asks': 'studio.runtimes.trouble.tries.asks',
  'tries.over': 'studio.runtimes.trouble.tries.over',
  'webhook.off': 'studio.runtimes.trouble.webhook.off',
  'worker.missing': 'studio.runtimes.trouble.worker.missing',
}

/** What operators have to repair, with how many of each. */
export function troubleLines(t: TFunction, troubles: readonly { code: string; count: number }[]): { about: string; count: number; text: string }[] {
  return troubles.map(({ code, count }) => ({ about: code, count, text: Object.hasOwn(TROUBLES, code) ? t(TROUBLES[code]!) : t('studio.runtimes.trouble.other', { code }) }))
}

const TAKES: Readonly<Record<StudioRuntime['takes'][number], string>> = {
  releases: 'studio.runtimes.takes.releases', try: 'studio.runtimes.takes.try', tests: 'studio.runtimes.takes.tests', tables: 'studio.runtimes.takes.tables', fields: 'studio.runtimes.takes.fields', rules: 'studio.runtimes.takes.rules',
}
export const takesWords = (t: TFunction, takes: StudioRuntime['takes']): string[] => takes.map((one) => t(TAKES[one]))

/** Dollars as models are billed. Under a dollar the parts of a cent count too. */
export function dollars(amount: string | number): string {
  const value = Number(amount)
  return numberFormat(activeLanguage(), { style: 'currency', currency: 'USD', maximumFractionDigits: value > 0 && value < 1 ? 4 : 2 }).format(value)
}
