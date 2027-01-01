import type { RouteId } from '../api/routes.ts'
import type { Missed } from './missed.ts'

/**
 * Requests that change nothing on which somebody counts after they have left: no button of `e2e/support/buttons.ts` sends them, and another test of the browser breaks their
 * answers. What is neither here nor there fails in `e2e/buttons.e2e.ts`.
 */
export const QUIET: ReadonlySet<RouteId> = new Set<RouteId>([
  // What the checks of a program make of an example (guard.e2e.ts loses its answer), a search whose text is too long for an address, what a link is good for and an entry of a long list, which stand in no address, what a server offers, what became of an action, whose account a connection has, whether a program of an agent comes out the same, a question to the facts of documents, what is in a database, what a search over several bases, a round of judging or a set of tests would take, and whether a record is as it was written. changes-overview.e2e.ts, mcp.e2e.ts, other-agents.e2e.ts, kept-values.e2e.ts, repeat.e2e.ts, calculate.e2e.ts, knowledge-facts-corners.e2e.ts and questions-page.e2e.ts break those answers.
  // What a maker of models has, and a try of one before it is saved, keep nothing: makers.e2e.ts loses their answer. What an agent would get from the memory is only shown, and so are the tools that a server has for a memory: memory-tools.e2e.ts loses that answer. A trial of an account outside begins one machine there and ends it, and changes nothing here: outside-places.e2e.ts loses its answer.
  'models.look_at_maker', 'models.look_again', 'models.try_model', 'page_reading.try', 'memory.try', 'memory.service_tools', 'guard.ask', 'case_sets.look', 'case_sets.open',
  'connections.check.account', 'event_addresses.look', 'knowledge_bases.search', 'knowledge_bases.try_page', 'actions.look', 'pages.find', 'outside_page.look', 'kept.look',
  'connections.questions.look', 'connections.questions.draft', 'knowledge_facts.ask', 'knowledge_groups.search', 'outside_places.try', 'quality_rounds.look', 'mcp_servers.look',
  'mcp_servers.look_again', 'mcp_servers.for_package', 'other_agents.look', 'other_agents.look_again', 'other_agents.for_package', 'runs.program_again', 'schedules.look', 'changes.check_seal',
  // A file goes on by itself after each of these faults, without a press. start-with-file.e2e.ts and knowledge-base-files.e2e.ts break it at each place.
  // A measure of a model asks for its next texts by itself, and what was judged is not judged twice: judged-rules.e2e.ts.
  // Where somebody is in a short tour is kept without a word, and nothing is lost when it is not: tours.e2e.ts.
  'files.begin', 'files.go_on', 'files.drop', 'knowledge_bases.begin_file', 'knowledge_bases.go_on_with_file', 'knowledge_bases.drop_file', 'rule_measures.go', 'my_tours.keep',
  // A link that nobody was told of lies there for a day, as a file does that no run began with. The page says that it was not taken, and the next press takes it: start-with-link.e2e.ts.
  'files.link',
])

/** Whether the second says what the first does: a part of a page that is loaded by itself hears of the same mistake, or somebody has pressed again and was refused for the same reason. */
export const isSame = (one: Missed, other: Missed): boolean => {
  const code = ({ why }: Missed): string => ('code' in why ? why.code : '')
  return one.why === other.why || (one.to === other.to && one.what === other.what && code(one) === code(other))
}

/** What the person has to hear, each thing once, and the newest at the end. */
export const toSay = (all: readonly Missed[]): Missed[] => all.filter((one, at) => !QUIET.has(one.what) && !all.some((later, its) => its > at && isSame(one, later)))
