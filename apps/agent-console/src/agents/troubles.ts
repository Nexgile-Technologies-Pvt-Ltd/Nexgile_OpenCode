/** What the entries of an area are called that an operator has to repair (docs/agents/runtime.md). What happened stands in the words of the Runtime beside them. */
import type { Answer } from '../api/client.ts'
import type { TextKey } from '../i18n/index.ts'
import type { Feature } from '../pages/index.ts'

export type Trouble = Answer<'troubles.list'>['troubles'][number]

/** Each has a text `problems.about.<code>`. One that is not here yet is shown too, with its code. */
export const TROUBLES = [
  'a2a.agent_gone',
  'action.in_turns',
  'agent.silent',
  'alert.agent_gone',
  'alert.not_sent',
  'alert.subject_gone',
  'area.recovering',
  'bases.nobody',
  'budget.agent_gone',
  'budget.near',
  'budget.used_up',
  'case.came_too_often',
  'channel.agent_gone',
  'channel.button_changed',
  'channel.certificate_ends',
  'channel.file_not_read',
  'channel.login',
  'channel.not_answered',
  'channel.not_sent',
  'channel.refused',
  'channel.thread_not_read',
  'check.away',
  'connection.account',
  'connection.certificate_ends',
  'connection.changed',
  'connection.day_used_up',
  'connection.refused',
  'connection.secret_ends',
  'connection.share_nearly_used_up',
  'connection.share_used_up',
  'content.harm',
  'content.rule',
  'danger.may_have_come',
  'event.refused',
  'event_address.certificate_ends',
  'event_address.workflow_gone',
  'facts.graph_away',
  'facts.graph_changed',
  'facts.graph_left',
  'files.not_deleted',
  'files.office_away',
  'files.scanner_away',
  'files.space',
  'files.virus',
  'identity.ends_soon',
  'identity.shared_account',
  'identity.sponsor_gone',
  'index.own_away',
  'index.own_left',
  'key.ends_soon',
  'mail.not_reached',
  'mail.not_sent',
  'map.ends_soon',
  'map.no_look',
  'map.nobody',
  'map.stopped',
  'map.unclear',
  'memory.service_away',
  'memory.service_changed',
  'memory.service_keeps',
  'model.away',
  'model.certificate_ends',
  'model.ends_soon',
  'model.model_gone',
  'model.no_pictures',
  'model.no_price',
  'model.not_allowed',
  'model.not_for_agent',
  'model.not_set_up',
  'model.not_tested',
  'model.other_version',
  'model.takes_turns',
  'outside.closed',
  'outside.not_asked',
  'outside.not_delivered',
  'pages.nobody',
  'public.agent_gone',
  'quality.agent_gone',
  'quality.fell',
  'quality.low',
  'record.not_kept',
  'record.wrong',
  'release.key_ends_soon',
  'release.lacks',
  'release.refused',
  'release.revoked',
  'release.taken_back',
  'release.tests',
  'report.not_sent',
  'request.may_have_come',
  'request.person_wanted',
  'request.somebody_died',
  'rules.not_held',
  'rules.not_taken',
  'schedule.no_connection',
  'schedule.same_case',
  'schedule.workflow_gone',
  'search.left_out',
  'search.model_away',
  'search.no_index',
  'search.no_model',
  'search.no_pgvector',
  'secret.line_break',
  'secret.new_refused',
  'secret.renew_soon',
  'secret.unreadable',
  'settings.ends_soon',
  'start.changed',
  'start.in_circles',
  'start.not_asked',
  'start.not_told',
  'start.one_sender',
  'start.refused',
  'studio.clock',
  'studio.refused',
  'telemetry.away',
  'tools.changed',
  'tools.no_look',
  'tries.asks',
  'tries.over',
  'webhook.off',
  'worker.missing',
] as const

export const titleOf = (code: string): TextKey => {
  const known = TROUBLES.find((one) => one === code)
  return known ? `problems.about.${known}` : 'problems.about.other'
}

interface Repair {
  parts: string[]
  text: TextKey
  /** What is open there. */
  open?: string | undefined
  /** What the page is asked for. */
  query?: string
  /** The part without which the area has no such page. */
  feature?: Feature
}

/** The page on which somebody repairs it, as its parts below the area. Null: that is done in the settings, or at another system. */
export function pageOf({ code, about }: Pick<Trouble, 'code' | 'about'>): Repair | null {
  const [group] = code.split('.')
  if ((code === 'record.wrong' || code === 'content.harm' || code === 'case.came_too_often' || group === 'tries') && about.run) return { parts: ['runs', about.run], text: 'problems.to.run' }
  if (code === 'content.rule' && about.what && about.rule) return { parts: ['runs'], query: new URLSearchParams({ rule: `${about.what}/${about.rule}` }).toString(), text: 'problems.to.runs' }
  if (group === 'release') return about.release ? { parts: ['releases', about.release], text: 'problems.to.release' } : { parts: ['releases'], text: 'problems.to.releases' }
  // the amount of a day that an administrator gave an agent for people without an account is no budget of a file: it is changed where the agent is opened
  if (group === 'budget' && about.budget?.startsWith('public:')) return { parts: ['public-agents'], text: 'problems.to.public', feature: 'public_agents' }
  if (group === 'public') return { parts: ['public-agents'], text: 'problems.to.public', feature: 'public_agents' }
  // the switches for agents of other platforms stand on the page with ours to them
  if (group === 'a2a') return { parts: ['connections'], query: 'list=agents', text: 'problems.to.offers', feature: 'a2a' }
  if (group === 'budget') return { parts: ['limits'], text: 'problems.to.cost', feature: 'budgets' }
  if (group === 'report') return { parts: ['cost'], text: 'problems.to.use', feature: 'usage' }
  if (group === 'alert') return { parts: ['alerts'], text: 'problems.to.alerts', feature: 'alerts' }
  if (group === 'channel') return { parts: ['channels'], text: 'problems.to.channels' }
  if (code === 'secret.renew_soon' && about.named) return { parts: ['secrets', about.named], text: 'problems.to.secret', feature: 'connections' }
  // a new secret is one that somebody gave on a page, and there it has the name of its connection
  const connection = group === 'connection' || group === 'worker' ? about.connection : code === 'secret.new_refused' ? about.secret : undefined
  if (connection !== undefined) return { parts: ['connections', 'all', connection], text: 'problems.to.connection', feature: 'connections' }
  if (group === 'key' || code === 'mail.not_reached') return { parts: ['access'], text: 'problems.to.access' }
  if (group === 'map') return { parts: ['sources'], text: 'problems.to.sources' }
  if (group === 'model') return { parts: ['models'], text: 'problems.to.models' }
  // the page of the companies whose people may be asked. The question or approval itself is asked inside, and stands in the inbox
  if (code === 'outside.not_asked' && about.why === 'domain') return { parts: ['outside'], text: 'problems.to.outside', feature: 'flows' }
  if (group === 'bases') return { parts: ['knowledge-bases', ...(about.base ? [about.base] : [])], text: 'problems.to.base', feature: 'knowledge' }
  if (code === 'files.space') return { parts: ['files'], text: 'problems.to.files', feature: 'files' }
  if (group === 'pages') return { parts: ['pages'], text: 'problems.to.pages' }
  if (group === 'quality') return { parts: ['quality', ...(about.package && about.agent ? [about.package, about.agent] : [])], text: 'problems.to.quality' }
  if (group === 'danger') return { parts: ['danger'], text: 'problems.to.danger', feature: 'organization_rules' }
  if (group === 'request') return { parts: ['requests'], text: 'problems.to.requests', feature: 'organization_rules' }
  if (group === 'rules') return { parts: ['overview'], text: 'problems.to.overview' }
  if (group === 'tools') return { parts: ['tools'], text: 'problems.to.tools' }
  if (group === 'schedule') return { parts: ['starts', 'clock'], text: 'problems.to.schedules' }
  if (group === 'event_address' || (code === 'event.refused' && about.trigger)) return { parts: ['starts', 'systems'], open: about.trigger, text: 'problems.to.addresses' }
  // whoever lets one of them go on, or cancels it, does that on the page of the run
  if (code === 'start.in_circles') return { parts: ['runs'], query: 'state=paused', text: 'problems.to.runs' }
  // who begins very many is another system or a mail, and never a person or the clock
  if (code === 'start.one_sender') return { parts: ['starts', 'systems'], text: 'problems.to.starts' }
  if (group === 'event' || group === 'start') return { parts: ['starts'], text: 'problems.to.starts' }
  return null
}
