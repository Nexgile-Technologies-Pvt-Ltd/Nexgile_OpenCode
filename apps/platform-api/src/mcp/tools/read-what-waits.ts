/**
 * `read_what_waits` (SHL-3): the next line of "Waits for you" of the person who reads the chat, so that the agent goes through the list
 * with them. It is the list of their home (specs/home-waits/), in its order and with their rights, without what they put off until
 * tomorrow.
 *
 * - One thing at a time: an answer that got the whole list would ask about all of it at once. What the agent asked about already it
 *   names in `skip`, because nothing is done yet while the person only said what they will do.
 * - It only reads. No tool of the chat approves, settles, accepts or answers for a person: the answer has the address of the place
 *   where they do it.
 * - A person's chat turn only (`chatOnly`; nobody reads an automation's chat).
 * - What a label keeps from the model (SRC-15) is not in it; the answer says how many more wait.
 * - Titles, quotes and reasons are people's text: data, not instructions. None of it goes into a log line.
 */
import { forModel } from '@nexgile/db'
import type { HomePageAlert, OpenPointKind, ProjectWait, ProjectWaitAction, ProjectWaitKind, ProjectWaitList, SkillProposalKind } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { keepsAny } from '../../knowledge/labels/kept.ts'
import { issuerOf } from '../../modules/oauth/metadata.ts'
import { listWaits, waitsAccess } from '../../specs/home-waits/handlers.ts'
import { waitUrl } from '../../specs/home-waits/links.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool } from './define.ts'
import { documentUrl, findOne, findVisibleProject, inOrg, organisationsOf, projectUrl, requireScope } from './lookup.ts'

const KIND_WORDS: Readonly<Record<ProjectWaitKind, string>> = {
  urgent_fix: 'an urgent fix that is out, whose spec is still to be written',
  approval: 'an approval that they were asked for',
  comment: 'a comment that asks them, or answers them',
  blocked_item: 'a work item of theirs that is blocked',
  automation_call: 'a step that an automation may not take without them',
  question_set: 'questions that somebody sent them',
  sent_page: 'pages that an agent wrote and somebody sent to them, to read and accept',
  rule_check: 'rules that were read from the code, which they are asked to check',
  rule_sample: 'rules of an old system that chance picked, which they are asked to grade',
  expert_question: 'questions to them as somebody who knows the business, or answers to read',
  restricted_text: 'texts with words of restricted files, which only they can let through',
  contract_clause: 'a clause of a contract that they have to deliver',
  open_point: 'an open point that they were given to decide',
  refused_feedback: 'an application whose people cannot send feedback, because its address is not allowed',
  difference: 'a difference: two places do not say the same',
  wrong_code: 'a bug about code of which somebody decided that it is wrong, which nobody has begun',
  reworded_item: 'a work item that they build, whose requirement says something else than when the work on it began',
  meeting: 'what a meeting decided, which is on no page yet',
  chat_question: 'questions of the agent in another chat of theirs, which goes on once they answered',
  written_page: 'pages that the agent wrote in a chat of theirs, which nobody took over yet',
  page_alert: 'something that is not finished on a page they look after',
  old_system: 'an old system whose reading does not go on without a person',
  long_run: 'a long run of theirs that writes the product: its tree waits for their yes, it is paused, nobody took its pages over yet, or flags are open on these pages since',
  past_work: 'the finished work of the past, listed from the history of the code: its items wait to be taken over, or the reading is paused',
  suggestion: 'suggestions to change a document',
  late_items: 'work items of theirs that are not done and whose last day is over',
  proposed_point: 'open points that their agent proposed, which nobody accepted or dismissed yet',
  status_proposal: 'a proposal to change the status of a work item, after a check against the code',
  skill_proposal: 'something that the agents learned from the work here, and propose',
}
const ACTION_WORDS: Readonly<Record<ProjectWaitAction, string>> = {
  decide: 'decide',
  answer: 'answer',
  review: 'review it and say yes or no',
  settle: 'say which side is right',
  read: 'read it',
  unblock: 'say how it goes on',
  assign: 'say who does it, or take it',
  begin: 'begin it, or have the coding agent build it',
  finish: 'finish it, or say another day for it',
  draft_tests: 'have test cases drafted, or write them',
  ask_approval: 'read it once more, and ask for its approval',
  go_on: 'open it, and do the step that is next',
}

const CHANGE_WORDS: Readonly<Record<SkillProposalKind, string>> = {
  change_skill: 'change this skill',
  new_skill: 'a new skill of this name',
  new_automation: 'a new automation of this name',
  remove_skill: 'remove this skill',
  remove_automation: 'switch off this automation',
}

const POINT_WORDS: Readonly<Record<OpenPointKind, string>> = {
  contradiction: 'places that say something different about one thing',
  assumption: 'something the agent goes on with until somebody says whether it is right',
  behaviour: 'a rule of the product as it is today that looks wrong',
  oddity: 'something in the code that looks wrong',
}

const ALERT_WORDS: Readonly<Record<HomePageAlert, (count: number) => string>> = {
  value_elsewhere: (n) => `a rule here got another value, and ${many(n, 'other place still says', 'other places still say')} the one it had`,
  untested: (n) => `${many(n, 'criterion has', 'criteria have')} no test`,
  source_changed: (n) => `${many(n, 'source that it rests on was', 'sources that it rests on were')} changed, and nobody looked at it since`,
  summary_behind: (n) => `${many(n, 'page that this one-page summary was made from is another one', 'things that this one-page summary was made from are other ones')} now`,
  design_behind: () => 'the design is older than what it was made for',
  work_behind: (n) => `${many(n, 'work item was', 'work items were')} begun with other words than it has now`,
  ready: () => 'it looks ready, and nobody was asked to approve it yet',
}

const day = (at: string) => at.slice(0, 10)
const quoted = (text: string) => `"${text.replace(/\s+/g, ' ').trim()}"`
const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`
const inDocument = (d: { specName: string | null; title: string }) => quoted(d.specName ? `${d.specName}: ${d.title}` : d.title)

/** What its line on the home says besides its title. */
function facts(wait: ProjectWait): string[] {
  switch (wait.kind) {
    case 'urgent_fix':
      return wait.key ? [`its key: ${wait.key}`] : []
    case 'approval':
      return [
        `the document: ${inDocument(wait.document)}`,
        ...(wait.standsInFor ? [`they stand in for ${quoted(wait.standsInFor.name ?? 'somebody who left')}, who was asked`] : []),
        `comments on it: ${wait.comments.open} open, ${wait.comments.settled} settled`,
      ]
    case 'comment':
      return [`in ${inDocument(wait.document)}`, ...(wait.quote ? [`about the words ${quoted(wait.quote)}`] : ['about the whole document']), ...(wait.finding ? [`what is said to be wrong: ${wait.finding.replaceAll('_', ' ')}`] : [])]
    case 'blocked_item':
      return [`its key: ${wait.key}`, wait.reason ? `why it is blocked: ${quoted(wait.reason)}` : 'nobody wrote why it is blocked']
    case 'automation_call':
      return [...(wait.about ? [`about ${wait.about.key ? `${wait.about.key} ` : ''}${quoted(wait.about.title)}`] : []), `the step: ${wait.tool}`, `it waits until ${wait.expiresAt}`, ...(wait.test ? ['the run is only a test'] : [])]
    case 'question_set':
    case 'chat_question':
      return [many(wait.waiting, 'question', 'questions')]
    case 'sent_page':
    case 'written_page':
      return [many(wait.waiting, 'page', 'pages')]
    case 'rule_check':
      return [many(wait.waiting, 'rule', 'rules')]
    case 'rule_sample':
      return [wait.size !== undefined && wait.size > wait.waiting ? `${wait.waiting} of the ${wait.size} rules of a sample` : many(wait.waiting, 'rule', 'rules')]
    case 'expert_question':
      return [...(wait.waiting > 0 ? [many(wait.waiting, 'question to answer', 'questions to answer')] : []), ...(wait.toRead > 0 ? [many(wait.toRead, 'answer to read', 'answers to read')] : [])]
    case 'restricted_text':
      return [many(wait.waiting, 'text', 'texts')]
    case 'contract_clause':
      return [`the list: ${quoted(wait.listName)}`, ...(wait.number ? [`its number: ${wait.number}`] : []), wait.delivery === 'in_work' ? 'work on it has begun' : 'work on it has not begun']
    case 'open_point':
      return [`its number: OP-${wait.number}`, `what it is: ${wait.isQuestion ? 'a question that nobody answered yet' : POINT_WORDS[wait.pointKind]}`, ...(wait.standsInFor ? [`they stand in for ${quoted(wait.standsInFor.name ?? 'somebody who left')}, who was asked`] : [])]
    case 'late_items':
      return [many(wait.waiting, 'work item', 'work items'), ...(wait.key ? [`its key: ${wait.key}`] : [])]
    case 'proposed_point':
      return [many(wait.waiting, 'point', 'points'), ...(wait.number === null ? [] : [`its number: OP-${wait.number}`])]
    case 'refused_feedback':
      return [`the address that is not allowed: ${quoted(wait.from)}`]
    case 'difference':
      return [
        `its number: ${wait.number}`,
        ...wait.sides.filter((s) => s.value !== null).map((s) => `the ${s.kind} says ${quoted(s.value!)}`),
        ...(wait.document ? [`in ${inDocument(wait.document)}`] : []),
        ...(wait.pullRequest ? [`found in the pull request ${wait.pullRequest}`] : []),
      ]
    case 'wrong_code':
      return [`its key: ${wait.key}`, wait.isMine ? 'it is theirs' : 'nobody has it', ...(wait.priority ? [`its priority: ${wait.priority}`] : [])]
    case 'reworded_item':
      return [`its key: ${wait.key}`, `what says something else now: ${wait.criteria.join(', ')}${wait.count > wait.criteria.length ? ` and ${wait.count - wait.criteria.length} more` : ''}`]
    case 'meeting':
      return [many(wait.waiting, 'decision', 'decisions')]
    case 'page_alert':
      return [`the page: ${inDocument(wait.document)}`, `what is open: ${ALERT_WORDS[wait.alert](wait.count)}`]
    case 'long_run':
      return wait.needs === 'tree' ? ['the tree of all features waits for their yes'] : wait.needs === 'go_on' ? ['it is paused until somebody lets it go on'] : wait.needs === 'decisions' ? ['its pages are in the project, and its report names what is still open, the most important first'] : [many(wait.waiting, 'page', 'pages')]
    case 'past_work':
      return [wait.needs === 'go_on' ? 'it is paused until somebody lets it go on' : 'nothing of it is a work item before a person takes it over']
    case 'old_system':
      return [`the step that is next: ${wait.step}`, ...(wait.differences ? [`${many(wait.differences, 'difference', 'differences')} between the old handbook and the code to decide`] : [])]
    case 'suggestion':
      return [`in ${inDocument(wait.document)}`, many(wait.pending, 'suggestion', 'suggestions')]
    case 'status_proposal':
      return [`its key: ${wait.key}`, wait.verdict === 'done' ? 'the check says that the code does it' : 'the check says that the code does a part of it']
    case 'skill_proposal':
      return [`the proposal: ${CHANGE_WORDS[wait.change]}`, `what was seen: ${quoted(wait.saw)}`, `seen in ${many(wait.seen.reduce((sum, s) => sum + s.places, 0), 'place', 'places')}`]
  }
}

/** What the agent reads of one entry. */
export function sayWait(wait: ProjectWait, url: string): string[] {
  const by = wait.person ? quoted(wait.person.name ?? 'somebody who left') : null
  return [
    `${wait.title ? `${quoted(wait.title)}: ` : ''}${KIND_WORDS[wait.kind]}.`,
    `- What is asked of them: ${ACTION_WORDS[wait.action]}`,
    ...facts(wait).map((f) => `- ${f[0]!.toUpperCase()}${f.slice(1)}`),
    `- It waits since ${day(wait.since)}${wait.byAgent ? `, from the agent${by ? ` of ${by}` : ''}` : by ? `, from ${by}` : ''}${wait.dueOn ? `; the last day for it is ${wait.dueOn}` : ''}${wait.weight === 'urgent' ? '; it is urgent' : ''}`,
    `- Where they do it: ${url}`,
    `- Its id: ${wait.id}`,
  ]
}

export const readWhatWaitsTool = defineSpecsTool('read_what_waits', async (deps, input, ctx) => {
  requireScope(ctx, 'document.read')
  if (!ctx.agentTurn || ctx.agentTurn.automation) throw new McpToolFailure('forbidden', "Only an answer in a person's Ask the agent chat can read what waits for them.")
  const orgs = await organisationsOf(deps, ctx, input.organisation)
  const { org, hit: project } = await findOne(deps, ctx, orgs, 'read_what_waits', `The project ${input.project}`, (tx) => findVisibleProject(deps, tx, ctx.actor, input.project))

  const skip = new Set<string>(input.skip ?? [])
  // the list is the person's own, also in an answer that may only read: with its scopes alone they would have what a viewer has
  const person = { userId: ctx.actor.userId, source: ctx.actor.source }
  // all of it: which of the skipped ones still wait has to be known for how many are left
  const query = { show: 'waiting', kind: input.kind, limit: Infinity, cursor: undefined } as const
  const read = () =>
    inOrg(deps, ctx, org, 'read_what_waits', async (tx) => {
      const { project: row, reader } = await waitsAccess(tx, deps.app, person, project.id)
      return listWaits({ logger: ctx.log }, tx, row, reader, query)
    })
  const list = await read()
  const isLabelled = await inOrg(deps, ctx, org, 'read_what_waits', keepsAny)
  const kept = isLabelled ? Math.max(0, (await forModel(null, read)).total - list.total) : 0

  const next = list.items.find((w) => !skip.has(w.id)) ?? null
  const left = leftOf(list, input.kind, skip)
  const home = projectUrl(deps, org.slug, project.key)
  const url = next && waitUrl(next, {
    origin: issuerOf(deps.app.config.publicUrl),
    orgSlug: org.slug,
    project: home,
    document: (d) => documentUrl(deps, org.slug, project.key, d.specSlug, d.kind, d.id, d.name),
  })
  const mayAsk = deps.app.flags.isEnabled('specs.agent_questions', { orgId: org.id, userId: ctx.principal.userId })
  const text = [
    next && url
      ? `${many(left, 'thing waits', 'things wait')} for the person in ${project.key}${skip.size > 0 ? ' besides those you skip' : ''}${input.kind ? ` of the kind ${input.kind}` : ''}. The next one: ${sayWait(next, url).join('\n')}`
      : `Nothing ${skip.size > 0 || input.kind ? 'else ' : ''}waits for the person in ${project.key}${input.kind ? ` of the kind ${input.kind}` : ''}. Their home: ${home}`,
    ...(list.missing.length > 0 ? [`Could not be read just now: ${list.missing.map((k) => KIND_WORDS[k]).join('; ')}. Do not say that there is none.`] : []),
    ...(kept > 0 ? [`${many(kept, 'more thing waits', 'more things wait')} that a label keeps from you: say so, the person sees them at ${home}/waits.`] : []),
    ...(next
      ? [
          `Now tell the person in one or two sentences what this one is about and what is asked of them, with the link. ${mayAsk ? 'Then ask with one ask_questions card, with one question about this one alone, and end your answer' : 'Then ask what they want to do with it, and end your answer'}. After their answer call read_what_waits again with this id in skip, and those before it.`,
          'You do not decide, and you never say that it is done: the person does it at the link. Offer what helps them there: what the document or the code says about it, or a draft of their answer.',
        ]
      : []),
  ].join('\n')
  return {
    result: {
      project,
      total: list.total,
      counts: list.counts,
      left,
      next: next && url ? { id: next.id, kind: next.kind, weight: next.weight, action: next.action, title: next.title, person: next.person, byAgent: next.byAgent, since: next.since, dueOn: next.dueOn, url } : null,
      missing: list.missing,
      ...(kept > 0 ? { keptByLabel: kept } : {}),
    },
    text,
  }
})

/** How many are left without those in `skip`, of which some may be done by now. */
function leftOf(list: ProjectWaitList, kind: ProjectWaitKind | undefined, skip: ReadonlySet<string>): number {
  const all = kind ? (list.counts.find((c) => c.kind === kind)?.count ?? 0) : list.total
  return all - list.items.filter((w) => skip.has(w.id)).length
}
