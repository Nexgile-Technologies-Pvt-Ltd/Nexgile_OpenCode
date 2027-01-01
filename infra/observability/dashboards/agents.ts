/** The dashboard of the agent runtime (CNS-5, docs/agents/telemetry.md). Its numbers come over OpenTelemetry, with the names that Prometheus gives them. */
import type { DashboardDef } from './build.ts'

const AGENTS = 'job="nexgile-agent-runtime",nexgile_area=~"$area"'
/** How things stand: an area has one number, and two for some minutes when the Runtime was updated. */
const stands = (metric: string, by = 'nexgile_area') => `max by (${by}) (${metric}{${AGENTS}})`
/**
 * What happened in the last hour. Agents work in tens an hour, so a rate per second says nothing, and `increase()` neither sees the first
 * of its kind nor gives whole numbers. The counts never begin anew (they are kept in the database), so this is what there is now without
 * what there was then. When no numbers came at that moment, the last ones before it count.
 */
const inHour = (metric: string, by: string) => {
  const now = `${metric}{${AGENTS}}`
  return `sum by (${by}) (max without (service_version) (${now})) - (sum by (${by}) (max without (service_version) (last_over_time(${now}[1h] offset 1h))) or 0 * sum by (${by}) (${now}))`
}
const agentP95 = (metric: string, by: string) => `histogram_quantile(0.95, sum by (le, ${by}) (increase(${metric}_bucket{${AGENTS}}[1h])))`

export const AGENTS_DASHBOARD: DashboardDef = {
  uid: 'nexgile-agents',
  title: 'Nexgile: agents',
  description: 'Runs of the agent runtime, what waits, what the gateway lets through, and what the models cost (CNS-5).',
  variables: [
    { name: 'tempo', label: 'Traces', type: 'datasource', query: 'tempo', current: {}, hide: 0, refresh: 1 },
    {
      name: 'area',
      label: 'Area',
      type: 'query',
      datasource: { type: 'prometheus', uid: '${prometheus}' },
      definition: 'label_values(nexgile_runs_open, nexgile_area)',
      query: { query: 'label_values(nexgile_runs_open, nexgile_area)', refId: 'area' },
      includeAll: true,
      allValue: '.*',
      multi: true,
      current: { text: 'All', value: '$__all' },
      hide: 0,
      refresh: 2,
      sort: 1,
    },
  ],
  rows: [
    {
      title: 'Cases',
      panels: [
        {
          title: 'Runs that are over',
          description: 'A click on "Duration" puts the slowest first. A click on the trace shows every step of the case on a line of time: the longest bar is the slow one. "approval" and "question" are the time that it waited for a person.',
          traces: true,
          columns: [['Start time'], ['nexgile.area', 'Area'], ['nexgile.package', 'Package'], ['Name', 'Run'], ['nexgile.result', 'Result'], ['Duration'], ['Span ID', 'Trace'], ['nexgile.run.id', 'Id in the Console']],
          targets: [{ expr: '{ resource.service.name = "nexgile-agent-runtime" && name =~ "run .*" && span.nexgile.area =~ "${area:pipe}" } | select(span.nexgile.package, span.nexgile.result, span.nexgile.run.id)' }],
          width: 24,
        },
      ],
    },
    {
      title: 'How things stand',
      panels: [
        { title: 'Runs that are not over', targets: [{ expr: `sum by (nexgile_state) (${stands('nexgile_runs_open', 'nexgile_area, nexgile_state')})`, legend: '{{nexgile_state}}' }], unit: 'short', min: 0 },
        { title: 'Problems that no operator took note of', targets: [{ expr: stands('nexgile_troubles_open', 'nexgile_area, nexgile_code'), legend: '{{nexgile_area}} {{nexgile_code}}' }], unit: 'short', min: 0 },
        { title: 'Waits for a person', targets: [{ expr: stands('nexgile_approvals_waiting'), legend: 'approvals {{nexgile_area}}' }, { expr: stands('nexgile_questions_waiting'), legend: 'questions {{nexgile_area}}' }], unit: 'short', min: 0 },
        { title: 'The oldest waits since', targets: [{ expr: stands('nexgile_approvals_oldest_age_seconds'), legend: 'approval {{nexgile_area}}' }, { expr: stands('nexgile_questions_oldest_age_seconds'), legend: 'question {{nexgile_area}}' }], unit: 's', min: 0 },
        { title: 'Actions with an unknown result', description: 'Nobody can say whether they happened (AgentActionUnknown).', targets: [{ expr: stands('nexgile_actions_unknown'), legend: '{{nexgile_area}}' }], unit: 'short', min: 0 },
        { title: 'The watch', description: 'How long ago the tools of the connected systems were looked at, and how late a schedule is (AgentWatchStopped, AgentScheduleLate).', targets: [{ expr: stands('nexgile_watch_last_look_age_seconds'), legend: 'last look {{nexgile_area}}' }, { expr: stands('nexgile_schedules_late_seconds'), legend: 'schedule late {{nexgile_area}}' }], unit: 's', min: 0 },
      ],
    },
    {
      title: 'Work in the last hour',
      panels: [
        { title: 'Runs by result', targets: [{ expr: inHour('nexgile_runs_finished_total', 'nexgile_workflow, nexgile_result'), legend: '{{nexgile_workflow}} {{nexgile_result}}' }], unit: 'short', min: 0 },
        { title: 'Duration of a run, p95', targets: [{ expr: agentP95('nexgile_run_duration_seconds', 'nexgile_workflow'), legend: '{{nexgile_workflow}}' }], unit: 's', min: 0 },
        { title: 'Reads and actions by result', targets: [{ expr: inHour('nexgile_tool_calls_total', 'nexgile_tool_kind, nexgile_result'), legend: '{{nexgile_tool_kind}} {{nexgile_result}}' }], unit: 'short', min: 0 },
        { title: 'Refused, by code', description: 'What the gateway or the business system did not do (AgentGatewayRefusesAll).', targets: [{ expr: inHour('nexgile_tool_refusals_total', 'nexgile_code'), legend: '{{nexgile_code}}' }], unit: 'short', min: 0 },
        { title: 'Duration of a read or an action, p95', description: 'From the request to the answer, without the wait for a person.', targets: [{ expr: agentP95('nexgile_tool_duration_seconds', 'gen_ai_tool_name'), legend: '{{gen_ai_tool_name}}' }], unit: 's', min: 0 },
        { title: 'Approvals by result', targets: [{ expr: inHour('nexgile_approvals_ended_total', 'nexgile_result'), legend: '{{nexgile_result}}' }], unit: 'short', min: 0 },
      ],
    },
    {
      title: 'Models in the last hour',
      panels: [
        { title: 'Calls by error', targets: [{ expr: inHour('nexgile_model_calls_total', 'gen_ai_request_model, error_type'), legend: '{{gen_ai_request_model}} {{error_type}}' }], unit: 'short', min: 0 },
        { title: 'Duration of a call, p95', targets: [{ expr: agentP95('nexgile_model_duration_seconds', 'gen_ai_request_model'), legend: '{{gen_ai_request_model}}' }], unit: 's', min: 0 },
        { title: 'Until the first word, p95', description: 'From the request to the first word that a person could read, in areas with the part "models". A model that only calls a tool has none.', targets: [{ expr: agentP95('nexgile_model_first_word_duration_seconds', 'gen_ai_request_model'), legend: '{{gen_ai_request_model}}' }], unit: 's', min: 0 },
        { title: 'Tokens', targets: [{ expr: inHour('nexgile_model_tokens_total', 'gen_ai_request_model, gen_ai_token_type'), legend: '{{gen_ai_request_model}} {{gen_ai_token_type}}' }], unit: 'short', min: 0 },
        { title: 'Cost in US dollars', targets: [{ expr: inHour('nexgile_model_cost_usd_total', 'nexgile_workflow'), legend: '{{nexgile_workflow}}' }], unit: 'currencyUSD', min: 0 },
      ],
    },
    {
      title: 'Programs in sealed boxes in the last hour',
      panels: [
        { title: 'Programs by result', description: 'With the limit that one came to, or why it was refused. "unavailable" means that no box could be made: the service that makes them is away, or its walls have a hole (docs/agents/sealed-box.md).', targets: [{ expr: inHour('nexgile_code_calls_total', 'nexgile_result, error_type'), legend: '{{nexgile_result}} {{error_type}}' }], unit: 'short', min: 0 },
        { title: 'Start of a program, p95', description: 'From the call to its first line, with the wait for a free box. More than 0.7 seconds means that too few boxes are kept warm, or too few may work at once.', targets: [{ expr: agentP95('nexgile_code_start_duration_seconds', 'nexgile_code_language'), legend: '{{nexgile_code_language}}' }], unit: 's', min: 0, threshold: 0.7 },
        { title: 'Duration of a program, p95', targets: [{ expr: agentP95('nexgile_code_duration_seconds', 'nexgile_code_language'), legend: '{{nexgile_code_language}}' }], unit: 's', min: 0 },
      ],
    },
    {
      title: 'Questions over several sources in the last hour',
      panels: [
        { title: 'Questions by result', description: 'Those of agents that ask several systems for one answer (docs/agents/questions-across.md). "no_answer" means that the agent got a reason in place of a number.', targets: [{ expr: inHour('nexgile_across_questions_total', 'nexgile_result'), legend: '{{nexgile_result}}' }], unit: 'short', min: 0 },
        { title: 'No answer, by reason', description: '"bad_query" means that the question did not fit the map. With the other ones a system was away, full, or protected itself.', targets: [{ expr: inHour('nexgile_across_refusals_total', 'nexgile_code'), legend: '{{nexgile_code}}' }], unit: 'short', min: 0 },
        { title: 'Time to an answer, p95', description: 'From the question to the answer, with every system and the putting together.', targets: [{ expr: agentP95('nexgile_across_duration_seconds', 'nexgile_package'), legend: '{{nexgile_package}}' }], unit: 's', min: 0 },
      ],
    },
    {
      title: 'Your own systems',
      panels: [
        { title: 'Events that wait for a receiver', targets: [{ expr: 'max by (nexgile_receiver) (nexgile_telemetry_waiting{job="nexgile-agent-runtime"})', legend: '{{nexgile_receiver}}' }], unit: 'short', min: 0 },
        { title: 'The oldest of them waits since', description: 'AgentTelemetryWaiting.', targets: [{ expr: 'max by (nexgile_receiver) (nexgile_telemetry_oldest_age_seconds{job="nexgile-agent-runtime"})', legend: '{{nexgile_receiver}}' }], unit: 's', min: 0, threshold: 900 },
      ],
    },
  ],
}
