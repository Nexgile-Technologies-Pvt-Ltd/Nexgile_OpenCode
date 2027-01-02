/** What a card, an entry of the list and the side page say about a step, in words. */
import type { TFunction } from 'i18next'
import type { Json } from '@nexgile/agent-spec/expr'
import { lookAt, type PackageFiles, type PackageModel } from '@nexgile/agent-spec/files'
import { type ProtectWay, WAY_NAMES } from '@nexgile/agent-spec/protect'
import { ApprovalSchema, COMPUTER_SIGN_INS, filePath, isScriptLanguage, LimitSchema, needsApproval, KEEPING_WAYS, nameOfHelper, QuestionOutsideSchema, QuestionMailSchema, kindToWrite, REMEMBER_WAYS, USUAL_PLANS, USUAL_TRIES_OF_CHECKS, USUAL_WAIT_FOR_CHECKS, USUAL_WORKBENCH, wayOfWriting, type WriteFileStep, WRITING_WAYS, type WritingWay, WRITTEN_KINDS, type Action, type PartName, type StepKind } from '@nexgile/agent-spec/schema'
import { factsOf, isError, isFields, textOf, type FactName, type Fields, type Picture, type PictureLane, type PictureStep } from '@nexgile/agent-picture'
import { formatLanguageName, formatList, formatNumber } from '../../format'
import { apart } from '../../shell/display'
import { answerTime, approvalWords, conditionWords, durationWords, expressionWords, fixedCondition, limitWords, mailWords, numberWords, outsideFiles, outsideRule, outsideWords, roleWords, scheduleWords, templateWords } from '../words'
import { reshapeFact } from '../reshape/words'
import { calculates, classOfStep, columnsOf, count as counted, megabytes, money, packagesOf, repositoryOf, scoredBy, scriptLanguage, scriptLimits, setRight, sourcesOfAnswer, type Speaker, word } from '../changes/values'
import { block, pageRules, writes } from '../changes/written'
import { speakerOf } from '../changes/phrase'
import { formLine, limitLines, resultWords, shapeLines } from '../data-words'

/** What the words need beside the step. */
export interface Context {
  t: TFunction
  model: PackageModel
  titles: ReadonlyMap<string, string>
  /** What stands in the file of a thing that is not finished yet and so not in the model. Null: there is no such file. */
  begun?(part: PartName, id: string): Fields | null
  /** What is known of another project whose flow a step starts (FLW-5): its title, the release that is taken now, and the unit that answers for it. */
  others?: OtherTitles
}
export type OtherTitles = (name: string, range: string) => { title: string; version: string | null; unit: string | null } | null

/** The context of a picture of these files. */
export function contextOf(t: TFunction, model: PackageModel, picture: Picture, files: PackageFiles, others?: OtherTitles): Context {
  return {
    t, model, titles: titlesOf(picture), others,
    begun(part, id) {
      const value = lookAt(files, filePath(part, id))?.value
      return isFields(value) ? value : null
    },
  }
}

export const titlesOf = (picture: Picture): ReadonlyMap<string, string> => new Map(picture.steps.filter(({ id, title }) => id && title).map(({ id, title }) => [id, title]))

/** The word of a kind of step, for `t`. */
export const KIND_WORDS: Readonly<Record<StepKind, string>> = {
  agent: 'studio.canvas.kind.agent', read: 'studio.canvas.kind.read', rule: 'studio.canvas.kind.rule', action: 'studio.canvas.kind.action', ask: 'studio.canvas.kind.ask',
  choose: 'studio.canvas.kind.choose', parallel: 'studio.canvas.kind.parallel', each: 'studio.canvas.kind.each', repeat: 'studio.canvas.kind.repeat',
  classify: 'studio.canvas.kind.classify', rank: 'studio.canvas.kind.rank', improve: 'studio.canvas.kind.improve', plan: 'studio.canvas.kind.plan', computer: 'studio.canvas.kind.computer', workbench: 'studio.canvas.kind.workbench', wait: 'studio.canvas.kind.wait',
  data: 'studio.canvas.kind.data', script: 'studio.canvas.kind.script', code: 'studio.canvas.kind.code', remember: 'studio.canvas.kind.remember', 'keep-in-knowledge': 'studio.canvas.kind.keep-in-knowledge', 'write-file': 'studio.canvas.kind.write-file', protect: 'studio.canvas.kind.protect', workflow: 'studio.canvas.kind.workflow', end: 'studio.canvas.kind.end',
}
/** What a kind of step does, in a sentence for somebody who sees it for the first time. */
export const KIND_ABOUT: Readonly<Record<StepKind, string>> = {
  agent: 'studio.canvas.about.agent', read: 'studio.canvas.about.read', rule: 'studio.canvas.about.rule', action: 'studio.canvas.about.action', ask: 'studio.canvas.about.ask',
  choose: 'studio.canvas.about.choose', parallel: 'studio.canvas.about.parallel', each: 'studio.canvas.about.each', repeat: 'studio.canvas.about.repeat',
  classify: 'studio.canvas.about.classify', rank: 'studio.canvas.about.rank', improve: 'studio.canvas.about.improve', plan: 'studio.canvas.about.plan', computer: 'studio.canvas.about.computer', workbench: 'studio.canvas.about.workbench', wait: 'studio.canvas.about.wait',
  data: 'studio.canvas.about.data', script: 'studio.canvas.about.script', code: 'studio.canvas.about.code', remember: 'studio.canvas.about.remember', 'keep-in-knowledge': 'studio.canvas.about.keep-in-knowledge', 'write-file': 'studio.canvas.about.write-file', protect: 'studio.canvas.about.protect', workflow: 'studio.canvas.about.workflow', end: 'studio.canvas.about.end',
}
/** Whether a step starts a flow of another project (FLW-5). */
export const isOfOther = ({ known, value }: Pick<PictureStep, 'known' | 'value'>): boolean => known === 'workflow' && textOf(value.package) !== ''
export const kindAbout = (t: TFunction, step: PictureStep): string => (isOfOther(step) ? t('studio.canvas.about.otherWorkflow') : step.known ? t(KIND_ABOUT[step.known]) : t('studio.canvas.about.unknown'))
export const kindWord = (t: TFunction, step: PictureStep): string => (isOfOther(step) ? t('studio.canvas.kind.otherWorkflow') : step.known ? t(KIND_WORDS[step.known]) : t('studio.canvas.kind.unknown', { kind: step.kind }))

/** The title of what a step uses, or its id when it is not there. */
function usedTitle({ model, begun }: Context, part: 'agents' | 'reads' | 'rules' | 'actions' | 'objects' | 'workflows', id: string): string {
  const entries: Readonly<Record<string, { title: string }>> = model[part]
  return (Object.hasOwn(entries, id) ? entries[id]!.title : textOf(begun?.(part, id)?.title)) || id
}
export function actionOf({ model }: Pick<Context, 'model'>, { known, value }: PictureStep) {
  const id = textOf(value.action)
  return known === 'action' && Object.hasOwn(model.actions, id) ? model.actions[id]! : null
}

export function whatWords(context: Context, step: PictureStep): string {
  const { t, model, titles } = context
  const { value } = step
  const field = (name: string) => textOf(value[name])
  // A half-written step has a sentence too
  const given = (name: string) => field(name) || '…'
  switch (step.known) {
    case null: return t('studio.canvas.what.unknown', { kind: step.kind })
    case 'agent': return usedTitle(context, 'agents', given('agent'))
    case 'classify': return t('studio.canvas.what.classify', { classes: classTitles(value) })
    case 'rank': return t('studio.canvas.what.rank', { items: expressionWords(t, given('items'), titles), by: given('by') })
    case 'improve': return t('studio.canvas.what.improve', {
      agent: usedTitle(context, 'agents', given('agent')), count: Number(value.at_once) || 1, goodFrom: amountOf(value.good_from), max: given('max'),
    })
    case 'plan': return t('studio.canvas.what.plan', {
      agent: usedTitle(context, 'agents', given('agent')), count: Number(value.at_once) || 1, max: given('max'), money: mostMoney(t, value) ?? '…',
    })
    case 'computer': {
      const sites = isFields(value.browser) && Array.isArray(value.browser.sites) ? value.browser.sites.length : 0
      return t('studio.canvas.what.computer', { count: sites, time: durationWords(t, given('timeout')), money: mostMoney(t, value) ?? '…' })
    }
    case 'workbench': {
      const { image, network, repositories } = isFields(value.workbench) ? value.workbench : ({} as Fields)
      const sites = isFields(network) && Array.isArray(network.sites) ? network.sites.length : 0
      const reaches = sites > 0 ? t('studio.canvas.workbench.sites', { count: sites }) : t('studio.canvas.workbench.packages')
      const works = Array.isArray(repositories) && repositories.length > 0
      return t('studio.canvas.what.workbench', {
        image: textOf(image) ? word('image')(image as Json, speakerOf(t, titles)) : '…', time: durationWords(t, given('timeout')), money: mostMoney(t, value) ?? '…',
        reaches: !isFields(network) ? t(works ? 'studio.canvas.workbench.repositories' : 'studio.canvas.workbench.closed') : works ? t('studio.canvas.workbench.repositoriesAnd', { reaches }) : reaches,
      })
    }
    case 'read': return usedTitle(context, 'reads', given('read'))
    case 'rule': return usedTitle(context, 'rules', given('rule'))
    case 'action': {
      const action = actionOf(context, step)
      if (!action) return context.begun?.('actions', given('action')) ? t('studio.canvas.what.actionUnfinished', { title: usedTitle(context, 'actions', given('action')) }) : t('studio.canvas.what.actionMissing', { id: given('action') })
      return t('studio.canvas.what.action', { object: usedTitle(context, 'objects', action.object), system: action.connection })
    }
    case 'ask': {
      const [role, standIn, time] = [roleWords(given('to')), roleWords(field('stand_in')), answerTime(t, given('deadline'), value.clock)]
      const who = isFields(value.outside) ? t('studio.canvas.what.andOutside', { who: role }) : role
      return standIn ? t('studio.canvas.what.askStandIn', { who, time, standIn }) : t('studio.canvas.what.ask', { who, time })
    }
    case 'choose': return t('studio.canvas.what.choose')
    case 'parallel': return t('studio.canvas.what.parallel')
    case 'each': return t('studio.canvas.what.each', { items: expressionWords(t, given('items'), titles), count: Number(value.at_once) || 1, max: given('max') })
    case 'repeat': return t('studio.canvas.what.repeat', { until: conditionWords(t, given('until'), titles), count: Number(value.max) || 1 })
    case 'wait':
      if (field('for')) return t('studio.canvas.what.waitFor', { time: durationWords(t, field('for')) })
      if (field('until')) return t('studio.canvas.what.waitUntil', { moment: expressionWords(t, field('until'), titles) })
      if (!field('event')) return '…'
      return t('studio.canvas.what.waitEvent', { event: given('event'), time: durationWords(t, given('deadline')) })
    case 'data': return reshapeFact(t, value.results)
    case 'script': return t('studio.canvas.what.script')
    case 'write-file': return fileWords(context, value)
    case 'code': return t('studio.canvas.what.code', { name: given('function'), system: given('connection') })
    case 'remember': return keepWords(context, value)
    case 'keep-in-knowledge': return knowledgeWords(context, value)
    case 'protect': return protectWords(t, value)
    case 'workflow': {
      if (!isOfOther(step)) return usedTitle(context, 'workflows', given('workflow'))
      const other = context.others?.(field('package'), field('release'))
      return other ? [`${apart(other.title)} ${other.version ?? field('release')}`.trim(), other.unit].filter(Boolean).join(' · ') : `${field('package')}/${given('workflow')}`
    }
    case 'end': return value.state === 'failed' ? t('studio.canvas.what.endFailed', { result: given('result') }) : t('studio.canvas.what.end', { result: given('result') })
  }
}

/** "Order, Question or Something else": the classes between which a step decides. */
function classTitles({ classes }: Fields): string {
  const names = Array.isArray(classes) ? classes.filter(isFields).map((one) => textOf(one.title) || textOf(one.id)).filter(Boolean) : []
  return names.length > 0 ? formatList(names, { type: 'disjunction' }) : '…'
}
const mostMoney = (t: TFunction, { budget }: Fields): string | null => (isFields(budget) && budget.money !== undefined ? money(budget.money as Json, speakerOf(t, new Map())) : null)
/** "at most 40 workers" and "at most 2 USD": the two limits that stand on the card of a plan. */
export function mostOfPlan(t: TFunction, { value }: Pick<PictureStep, 'value'>): { workers: string | null; money: string | null } {
  const [workers, most] = [Number(value.max), mostMoney(t, value)]
  return { workers: workers > 0 ? t('studio.canvas.plan.mostWorkers', { count: workers }) : null, money: most && t('studio.canvas.plan.mostMoney', { money: most }) }
}
const amountOf = (value: unknown): string => (textOf(value) ? numberWords(textOf(value)) : '…')

/** What a file is made of, and of which kind it is then. */
function fileWords({ t, titles }: Context, value: Fields): string {
  // a file with mistakes can hold anything in these fields: blocks are a list, a value is whatever is there, and only texts count in the others
  const isGiven = (way: WritingWay): boolean => (way === 'blocks' ? Array.isArray(value.blocks) : way === 'value' ? value.value !== undefined : textOf(value[way]) !== '')
  const given = Object.fromEntries(WRITING_WAYS.filter(isGiven).map((way) => [way, value[way]])) as Pick<WriteFileStep, WritingWay>
  const way = wayOfWriting(given)
  if (way === null) return '…'
  const kind = WRITTEN_KINDS.find((one) => one === value.as) ?? kindToWrite(given)
  return t(`studio.canvas.what.write.${way}`, { kind: t(`studio.changes.word.written.${kind}`), template: given.template, items: given.rows && expressionWords(t, given.rows, titles) })
}

/** What a step does with a value that the workflow keeps. */
function keepWords(context: Context, value: Fields): string {
  const { t } = context
  const name = textOf(value.name) || '…'
  const way = REMEMBER_WAYS.find((one) => value[one] !== undefined)
  if (way === undefined) return '…'
  const said = { name, value: plain(context, value[way]) }
  switch (way) {
    case 'set': return value.only_if === undefined ? t('studio.canvas.what.keep.set', said) : value.only_if === null ? t('studio.canvas.what.keep.setFirst', said) : t('studio.canvas.what.keep.setIf', { ...said, before: plain(context, value.only_if) })
    case 'add': return t('studio.canvas.what.keep.add', said)
    case 'put': return t('studio.canvas.what.keep.put', said)
    case 'look': return value.look === true ? t('studio.canvas.what.keep.look', said) : t('studio.canvas.what.keep.lookFor', said)
    case 'forget': return value.forget === true ? t('studio.canvas.what.keep.forget', said) : t('studio.canvas.what.keep.takeOut', said)
  }
}

/** What a step does with a knowledge base, and with which document. */
function knowledgeWords({ t, model, titles }: Context, value: Fields): string {
  const connection = textOf(value.connection)
  const known = model.connections?.connections ?? {}
  const base = (Object.hasOwn(known, connection) && textOf(known[connection]!.base)) || connection || '…'
  const said = { base, key: templateWords(t, textOf(value.key), titles) || '…' }
  if (value.look !== undefined) return t('studio.canvas.what.knowledge.look', said)
  if (value.take_out !== undefined) return t('studio.canvas.what.knowledge.takeOut', said)
  return textOf(value.items) ? t('studio.canvas.what.knowledge.each', { ...said, items: expressionWords(t, textOf(value.items), titles) }) : t('studio.canvas.what.knowledge.one', said)
}

/** "decrypt · key “north-pgp”". Of a signature, with what it is made. */
function protectWords(t: TFunction, value: Fields): string {
  const { do: does } = value
  const said = { key: textOf(value.key) || '…', way: WAY_NAMES[textOf(value.way) as ProtectWay] ?? (textOf(value.way) || '…') }
  return does === 'encrypt' ? t('studio.canvas.what.protect.encrypt', said) : does === 'decrypt' ? t('studio.canvas.what.protect.decrypt', said)
    : does === 'check' ? t('studio.canvas.what.protect.check', said) : t('studio.canvas.what.protect.sign', said)
}
/** What a step `protect` does, in words that stand before the text itself: whoever reads them decides who sees something that was locked. */
function protectRows(context: Context, value: Fields, say: (field: string, label: string, text: string | string[] | null) => void, saying: Speaker): void {
  const { t, titles } = context
  const names = (list: unknown): string[] | null => (Array.isArray(list) ? list.map(textOf) : null)
  const ofFields = names(value.fields)
  say('value', t('studio.canvas.row.protectValue'), textOf(value.value) && expressionWords(t, textOf(value.value), titles))
  say('way', t('studio.canvas.row.protectWay'), WAY_NAMES[textOf(value.way) as ProtectWay] ?? textOf(value.way))
  say('more_keys', t('studio.canvas.row.protectMoreKeys'), names(value.more_keys))
  say('fields', t('studio.canvas.row.protectFields'), ofFields)
  say('signature', t('studio.canvas.row.protectSignature'), textOf(value.signature) && expressionWords(t, textOf(value.signature), titles))
  say('sign_with', t('studio.canvas.row.protectSignWith'), textOf(value.sign_with))
  say('signed_by', t('studio.canvas.row.protectSignedBy'), textOf(value.signed_by))
  if (isFields(value.layout)) {
    const { as, order } = value.layout
    say('layout', t('studio.canvas.row.protectLayout'), [textOf(as) || 'base64', ...(names(order) ? [names(order)!.map((one) => t(`studio.form.choice.order_${one}`, one)).join(' · ')] : [])])
  }
  say('bound_to', t('studio.canvas.row.protectBoundTo'), templateWords(t, textOf(value.bound_to), titles))
  if (isFields(value.output)) say('output', t('studio.canvas.row.protectOutput'), shapeLines(value.output as Json, saying))
  if (value.do === 'decrypt') say('agents_may_read', t('studio.canvas.row.protectAgents'), value.agents_may_read === true ? t('studio.protect.read.everything') : names(value.agents_may_read) ?? t('studio.protect.read.nothing'))
  say('file_name', t('studio.canvas.row.fileName'), templateWords(t, textOf(value.file_name), titles))
}

/** When a step is not skipped. */
function whenWords({ t, titles }: Context, when: string): string {
  const fixed = fixedCondition(when)
  return fixed === true ? t('studio.canvas.whenAlways') : fixed === false ? t('studio.canvas.whenNever') : t('studio.canvas.onlyWhen', { when: conditionWords(t, when, titles) })
}

/** One fact of a card. The names and the lines that each has are in size.ts, so the picture and the list say the same. */
export function factWords(context: Context, step: PictureStep, name: FactName): string {
  const { t } = context
  switch (name) {
    // a plan has room for what has to come out
    case 'what': return [whatWords(context, step), step.known === 'plan' && templateWords(t, textOf(step.value.goal), context.titles)].filter(Boolean).join('. ')
    case 'limit': {
      // An answer is on the card as soon as it is given, although the action still needs others
      const limit = actionOf(context, step)?.limit ?? LimitSchema.safeParse(context.begun?.('actions', textOf(step.value.action))?.limit).data
      return limit ? limitWords(t, limit).join(' ') : t('studio.canvas.unknownLimit')
    }
    case 'approval': {
      const approval = actionOf(context, step)?.approval ?? ApprovalSchema.safeParse(context.begun?.('actions', textOf(step.value.action))?.approval).data
      return approval ? approvalWords(t, approval)[0]! : t('studio.canvas.unknownApproval')
    }
    case 'when': return whenWords(context, step.when!)
    case 'circle': return t('studio.canvas.circle', { steps: step.circle!.join(', ') })
    case 'finding': {
      const [first, ...more] = step.findings.filter(isError)
      return more.length === 0 ? first!.message : t('studio.canvas.moreFindings', { count: more.length, first: first!.message })
    }
  }
}
export const factsInWords = (context: Context, step: PictureStep): { name: FactName; lines: number; text: string }[] =>
  factsOf(step).map(({ name, lines }) => ({ name, lines, text: factWords(context, step, name) }))

/** The words above a lane: its title, and its condition or what comes after it. */
export function laneWords({ t, titles }: Context, lane: PictureLane, isWhole = false): { title: string; when: string | null } {
  switch (lane.kind) {
    case 'branch': return { title: lane.title, when: lane.when && (fixedCondition(lane.when) === true ? t('studio.canvas.lane.always') : fixedCondition(lane.when) === false ? t('studio.canvas.lane.never') : t('studio.canvas.lane.when', { when: conditionWords(t, lane.when, titles) })) }
    case 'otherwise': return { title: lane.title || t('studio.canvas.lane.otherwise'), when: null }
    case 'failure': return {
      title: isWhole ? t('studio.canvas.lane.wholeFailure') : t('studio.canvas.lane.failure'),
      when: isWhole ? t('studio.canvas.lane.thenEnd') : lane.then === 'continue' ? t('studio.canvas.lane.thenContinue') : t('studio.canvas.lane.thenStop'),
    }
    case 'body': return { title: '', when: null }
  }
}

/** How the workflow begins, one sentence for each trigger. */
export function startWords(t: TFunction, workflow: Fields): string[] {
  const triggers = Array.isArray(workflow.triggers) ? workflow.triggers.filter(isFields) : []
  if (triggers.length === 0) return [t('studio.canvas.start.byWorkflow')]
  return triggers.map((trigger) => {
    const title = textOf(trigger.title)
    const zone = textOf(trigger.time_zone) || textOf(workflow.time_zone)
    const how =
      trigger.kind === 'manual' ? t('studio.canvas.start.manual')
      : trigger.kind === 'api' ? t('studio.canvas.start.api')
      : trigger.kind === 'event' ? t('studio.canvas.start.event')
      : trigger.kind === 'app' ? t('studio.canvas.start.app', { connection: textOf(trigger.connection) })
      : trigger.kind === 'schedule' ? scheduleWords(t, textOf(trigger.cron), zone)
      : textOf(trigger.kind)
    return title && title !== how ? t('studio.canvas.start.titled', { title, how }) : how
  })
}

export interface Row {
  label: string
  /** Several values are a list. */
  text: string | string[]
}

const EFFECT: Readonly<Record<Action['effect'], string>> = { reversible: 'studio.canvas.effect.reversible', compensated: 'studio.canvas.effect.compensated', final: 'studio.canvas.effect.final' }

/** A value of the file for reading: a text as it is with words for its references, anything else as JSON. */
function plain({ t, titles }: Context, value: unknown): string {
  if (typeof value === 'string') return templateWords(t, value, titles)
  return typeof value === 'number' || typeof value === 'boolean' ? String(value) : JSON.stringify(value)
}

/** What a step gives: the values that a loop takes out, or what something from outside brings. */
const outputWords = (context: Context, isMap: boolean, output: Fields, saying: Speaker): string[] =>
  isMap ? Object.entries(output).map(([name, value]) => `${name}: ${plain(context, value)}`) : shapeLines(output as Json, saying)

/** The file of a script, such as `scripts/days-late.py`, or nothing while the step does not say which. */
export const scriptFile = ({ language, script }: Fields): string | null => (isScriptLanguage(language) && textOf(script) ? filePath(language, textOf(script)) : null)

/** Everything that a step says, for its side page. What has no words of its own comes last, so nothing is ever left out. */
export function rowsOf(context: Context, step: PictureStep): Row[] {
  const { t, model, titles } = context
  const { value } = step
  const rows: Row[] = []
  const saying = speakerOf(t, titles)
  const said = new Set(['id', 'title', 'description', 'kind', 'steps', 'branches', 'otherwise', 'deadline', 'clock', 'stand_in', 'to'])
  const say = (field: string, label: string, text: string | string[] | null | undefined) => {
    said.add(field)
    if (text && text.length > 0) rows.push({ label, text })
  }
  const action = actionOf(context, step)
  say(step.known ?? '', t('studio.canvas.row.what'), whatWords(context, step))
  if (action) {
    rows.push(
      { label: t('studio.canvas.row.uses'), text: action.title },
      { label: t('studio.canvas.row.effect'), text: t(EFFECT[action.effect]) },
      { label: t('studio.canvas.row.limit'), text: limitLines(action.limit as Json, speakerOf(t, 'action')) },
      { label: t('studio.canvas.row.approval'), text: approvalWords(t, action.approval) },
    )
    if (needsApproval(action.approval) && action.approval.mail) rows.push({ label: t('studio.canvas.row.mail'), text: mailWords(t, action.approval.mail, 'action') })
    if (action.undo) rows.push({ label: t('studio.canvas.row.undo'), text: usedTitle(context, 'actions', action.undo) })
  }
  const agent = (step.known === 'agent' || step.known === 'improve' || step.known === 'plan' || step.known === 'computer' || step.known === 'workbench') && Object.hasOwn(model.agents, textOf(value.agent)) ? model.agents[textOf(value.agent)]! : null
  if (agent) {
    rows.push(
      { label: t('studio.canvas.row.role'), text: agent.role },
      { label: t('studio.canvas.row.mode'), text: agent.mode === 'act' ? t('studio.canvas.mode.act') : t('studio.canvas.mode.read') },
    )
    // a plan can give its workers less
    if (step.known !== 'plan' || !Array.isArray(value.tools)) rows.push({ label: t('studio.canvas.row.tools'), text: agent.tools.length > 0 ? agent.tools : t('studio.canvas.noTools') })
    if (agent.calculate) rows.push({ label: t('studio.canvas.row.calculates'), text: calculates(agent.calculate as Json, saying) })
    if (agent.workbench && step.known !== 'workbench') rows.push({ label: t('studio.canvas.row.workbench'), text: benchRows(context, agent.workbench as unknown as Fields, saying).flatMap(({ text }) => text) })
    if (agent.write_files) rows.push({ label: t('studio.canvas.row.writes'), text: writes(agent.write_files as Json, saying) })
    if (agent.team) rows.push({ label: t('studio.canvas.row.helpers'), text: agent.team.helpers.map((helper) => (helper.package === undefined ? usedTitle(context, 'agents', helper.agent) : nameOfHelper(helper))) })
  }
  // The step says it in place of the agent
  const sources = step.known === 'agent' ? (value.sources ?? agent?.sources) : undefined
  if (sources !== undefined) {
    const { every_sentence: isOn, what_was_done: ofWork, every_question: ofAsked, model: judge } = sources as { every_sentence?: boolean; what_was_done?: boolean; every_question?: boolean; model?: string }
    const asked = sourcesOfAnswer(sources as Json, saying)
    say('sources', t('studio.canvas.row.sources'), judge && (isOn !== false || ofWork === true || ofAsked === true) ? [asked, t('studio.canvas.sourcesModel', { model: judge })] : asked)
  }
  if (step.known === 'classify' || step.known === 'rank' || step.known === 'improve') scoreRows(context, step, say, saying)
  if (step.known === 'plan') planRows(context, step, say, saying)
  if (step.known === 'computer') computerRows(context, step, say, saying)
  if (step.known === 'workbench') {
    say('agent', t('studio.form.label.agent'), usedTitle(context, 'agents', textOf(value.agent) || '…'))
    say('goal', t('studio.form.label.workbench_goal'), templateWords(t, textOf(value.goal), titles))
    for (const { label, text } of benchRows(context, isFields(value.workbench) ? value.workbench : {}, saying)) say('workbench', label, text)
    say('budget', t('studio.canvas.row.budget'), budgetOf(t, value.budget, saying))
  }
  say('question', t('studio.canvas.row.question'), templateWords(t, textOf(value.question), titles))
  if (Array.isArray(value.form)) say('form', t('studio.canvas.row.form'), value.form.filter(isFields).map((field) => formLine(field as Json, saying)))
  const mail = QuestionMailSchema.safeParse(value.mail).data
  if (mail) say('mail', t('studio.canvas.row.mail'), mailWords(t, mail, titles))
  const outside = QuestionOutsideSchema.safeParse(value.outside).data
  if (outside) say('outside', t('studio.canvas.row.outside'), [...outsideWords(t, outside, titles), ...outsideRule(t, outside), ...outsideFiles(t, outside, titles)])
  if (Array.isArray(value.never_by)) say('never_by', t('studio.canvas.row.never'), value.never_by.map((one) => templateWords(t, textOf(one), titles)))
  if (value.give_up) say('give_up', t('studio.canvas.row.giveUp'), durationWords(t, textOf(value.give_up)))
  say('when', t('studio.canvas.row.when'), step.when && whenWords(context, step.when))
  if (Array.isArray(value.after)) say('after', t('studio.canvas.row.after'), value.after.length > 0 ? value.after.map((id) => titles.get(textOf(id)) ?? textOf(id)) : t('studio.canvas.afterNothing'))
  if (step.known === 'script') {
    say('language', t('studio.canvas.row.language'), scriptLanguage(value.language as Json, saying))
    say('script', t('studio.canvas.row.script'), scriptFile(value))
    if (isFields(value.input)) say('input', t('studio.canvas.row.input'), outputWords(context, false, value.input, saying))
    say('limits', t('studio.canvas.row.limits'), scriptLimits(value.limits as Json, saying))
  }
  if (step.known === 'write-file') {
    say('name', t('studio.canvas.row.fileName'), templateWords(t, textOf(value.name), titles))
    say('content', t('studio.canvas.row.content'), textOf(value.content))
    if (Array.isArray(value.columns)) say('columns', t('studio.canvas.row.columns'), columnsOf(value.columns as Json))
    if (Array.isArray(value.blocks)) say('blocks', t('studio.canvas.row.fileBlocks'), value.blocks.map((one) => block(one as Json, saying)))
    if (value.value !== undefined) say('value', t('studio.canvas.row.fileValue'), isFields(value.value) ? Object.entries(value.value).map(([name, one]) => `${name}: ${plain(context, one)}`) : plain(context, value.value))
    if (isFields(value.shape)) say('shape', t('studio.canvas.row.fileShape'), shapeLines(value.shape as Json, saying))
    if (value.value !== undefined) {
      say('amounts', t('studio.canvas.row.fileAmounts'), word('amounts')((value.amounts ?? 'text') as Json, saying))
      if (value.as !== 'jsonl') say('layout', t('studio.canvas.row.fileLayout'), word('layout')((value.layout ?? 'readable') as Json, saying))
    }
    if (isFields(value.html)) say('html', t('studio.canvas.row.filePage'), pageRules(value.html as Json, saying))
    if (textOf(value.language)) say('language', t('studio.canvas.row.fileLanguage'), formatLanguageName(textOf(value.language)))
  }
  if (step.known === 'keep-in-knowledge') {
    const words = (list: unknown): string[] | null => (Array.isArray(list) ? list.map(textOf) : null)
    const isBrought = value.look === undefined && value.take_out === undefined
    say('name', t('studio.canvas.row.documentTitle'), templateWords(t, textOf(value.name), titles))
    say('file', t('studio.canvas.row.documentFile'), textOf(value.file) && expressionWords(t, textOf(value.file), titles))
    say('text', t('studio.canvas.row.content'), templateWords(t, textOf(value.text), titles))
    if (isFields(value.fields)) say('fields', t('studio.canvas.row.documentFields'), Object.entries(value.fields).map(([name, given]) => `${name}: ${plain(context, given)}`))
    if (isBrought) say('readers', t('studio.canvas.row.documentReaders'), words(value.readers)?.map(roleWords) ?? t('studio.canvas.knowledge.everybody'))
    say('hide', t('studio.canvas.row.documentHide'), words(value.hide)?.map((one) => t(`studio.unit.contentKind.${one}`)))
    if (value.look === undefined) {
      const time = textOf(value.deadline)
      say('then', t('studio.canvas.row.documentThen'), value.then === 'go_on' ? t('studio.canvas.knowledge.goOn') : time ? t('studio.canvas.knowledge.waitFor', { time: durationWords(t, time) }) : t('studio.canvas.knowledge.wait'))
      say('allowed', t('studio.canvas.row.documentAllowed'), t('studio.canvas.knowledge.allowed'))
    }
  }
  if (step.known === 'protect') protectRows(context, value, say, saying)
  if (isFields(value.with)) say('with', t('studio.canvas.row.with'), Object.entries(value.with).map(([name, given]) => `${name}: ${plain(context, given)}`))
  if (isFields(value.connections)) say('connections', t('studio.form.label.workflow_connections'), Object.entries(value.connections).map(([name, given]) => `${name}: ${plain(context, given)}`))
  if (isOfOther(step)) otherRows(context, step, say, saying)
  if (isFields(value.retry)) {
    const count = Number(value.retry.attempts) || 1
    const after = count > 1 ? t(value.retry.errors === 'any_error' ? 'studio.canvas.retryAfter.any' : 'studio.canvas.retryAfter.proven') : ''
    say('retry', t('studio.canvas.row.retry'), [t('studio.canvas.retry', { count, time: durationWords(t, textOf(value.retry.wait)) }), after].filter(Boolean).join(' '))
  }
  if (value.timeout) say('timeout', t(TIME_ROWS[step.known ?? ''] ?? 'studio.canvas.row.timeout'), durationWords(t, textOf(value.timeout)))
  if (step.known !== 'end') {
    const lane = step.failure && laneWords(context, step.failure).when
    say('on_failure', t('studio.canvas.row.failure'), lane
      ? t('studio.canvas.failure.steps', { count: step.failure!.steps.length, then: lane })
      : value.on_failure === 'continue' ? t('studio.canvas.failure.continue') : value.on_failure === 'stop' ? t('studio.canvas.failure.stop') : t('studio.canvas.failure.nothing'))
  }
  if (isFields(value.results)) say('results', t('studio.canvas.row.results'), Object.entries(value.results).map(([name, result]) => `${name}: ${resultWords(result as Json, saying)}`))
  if (step.known === 'parallel') say('at_once', t('studio.canvas.row.atOnce'), textOf(value.at_once))
  say('key', t('studio.canvas.row.key'), value.key === undefined || step.known === 'keep-in-knowledge' || step.known === 'protect' ? null : plain(context, value.key))
  say('version', t('studio.canvas.row.version'), textOf(value.version))
  if (isFields(value.output) && step.known !== 'protect') say('output', t('studio.canvas.row.output'), outputWords(context, step.known === 'each' || step.known === 'repeat', value.output, saying))
  if (value.message) say('message', t('studio.canvas.row.message'), templateWords(t, textOf(value.message), titles))
  for (const field of FACT_FIELDS[step.known ?? ''] ?? []) said.add(field)
  // For a file with mistakes too: a field without words is shown with its own name
  for (const [field, given] of Object.entries(value)) if (!said.has(field)) rows.push({ label: field, text: plain(context, given) })
  return rows
}

/** What a flow of another project is, wants and gives back, in the words of the form (`../others/OtherFlow.tsx`). */
function otherRows({ t, others }: Context, { value }: PictureStep, say: (field: string, label: string, text: string | string[] | null) => void, saying: Speaker): void {
  const [name, range] = [textOf(value.package), textOf(value.release)]
  const known = others?.(name, range)
  const version = known?.version ?? null
  say('package', t('studio.others.project'), known?.title ?? name)
  say('release', t('studio.others.release'), version === null || version === range ? range : [version, t('studio.others.release.later', { range })])
  if (!isFields(value.expects)) return
  const { input, output, changes } = value.expects
  if (isFields(input)) say('expects', t('studio.others.wants'), shapeLines(input as Json, saying))
  say('expects', t('studio.others.gives'), [
    ...(isFields(output) ? shapeLines(output as Json, saying) : [t('studio.others.gives.nothing')]),
    ...(changes === true ? [t('studio.others.changes')] : []),
  ])
}

/** What a step with a score says beside its first sentence: what it looks at, what counts, how sure it is, and what it may cost. */
function scoreRows({ t, titles }: Context, { known, value }: PictureStep, say: (field: string, label: string, text: string | string[] | null) => void, saying: Speaker): void {
  const given = (name: string) => (value[name] === undefined ? null : (value[name] as Json))
  const words = (name: string) => (textOf(value[name]) ? templateWords(t, textOf(value[name]), titles) : null)
  say('of', t('studio.canvas.row.of'), words('of'))
  const inWords = (name: string, words: (one: Json, say: Speaker) => string): string | null => {
    const one = given(name)
    return one === null ? null : words(one, saying)
  }
  if (Array.isArray(value.classes)) say('classes', t('studio.canvas.row.classes'), value.classes.filter(isFields).map((one) => classOfStep(one as Json, saying)))
  if (known === 'rank') {
    say('items', t('studio.canvas.row.items'), textOf(value.items) && expressionWords(t, textOf(value.items), titles))
    say('by', t('studio.canvas.row.by'), textOf(value.by))
    say('max', t('studio.canvas.row.most'), given('max') === null ? null : amountOf(value.max))
    say('at_once', t('studio.canvas.row.groups'), given('at_once') === null ? null : amountOf(value.at_once))
  }
  say('model', t('studio.canvas.row.model'), textOf(value.model))
  say('votes', t('studio.canvas.row.votes'), inWords('votes', counted('times')))
  say('set_right', t('studio.canvas.row.setRight'), inWords('set_right', setRight))
  say('score', t('studio.canvas.row.score'), inWords('score', scoredBy))
  say('without_gain', t('studio.canvas.row.withoutGain'), inWords('without_gain', counted('rounds')))
  say('budget', t('studio.canvas.row.budget'), budgetOf(t, value.budget, saying))
}
function budgetOf(t: TFunction, budget: unknown, saying: Speaker): string | null {
  if (!isFields(budget)) return null
  const most = money(budget.money as Json, saying)
  return budget.tokens === undefined ? most : t('studio.canvas.budgetWithTokens', { money: most, tokens: counted('tokens')(budget.tokens as Json, saying) })
}

/** What a step that plans its own work says beside its first sentence: what has to come out, how one worker is limited, who looks at the plan first, and what all of it may use. */
function planRows({ t, titles }: Context, { value }: PictureStep, say: (field: string, label: string, text: string | string[] | null) => void, saying: Speaker): void {
  const [worker, approval] = [isFields(value.worker) ? value.worker : {}, isFields(value.approval) ? value.approval : null]
  say('goal', t('studio.canvas.row.goal'), templateWords(t, textOf(value.goal), titles))
  if (Array.isArray(value.tools)) say('tools', t('studio.canvas.row.tools'), value.tools.length > 0 ? value.tools.map((one) => textOf(one)) : t('studio.canvas.noTools'))
  say('rounds', t('studio.canvas.row.plans'), t('studio.canvas.plan.rounds', { count: Number(value.rounds ?? USUAL_PLANS) || 1 }))
  const ofWorker: ReadonlyArray<string | false | null> = [
    textOf(worker.model) && t('studio.canvas.plan.workerModel', { model: textOf(worker.model) }),
    worker.max_model_calls !== undefined && t('studio.canvas.plan.workerCalls', { count: Number(worker.max_model_calls) || 1 }),
    textOf(worker.timeout) && durationWords(t, textOf(worker.timeout)),
    budgetOf(t, worker.budget, saying),
  ]
  say('worker', t('studio.canvas.row.worker'), ofWorker.filter((one) => typeof one === 'string' && one !== '') as string[])
  say('approval', t('studio.canvas.row.planApproval'), approval === null ? t('studio.canvas.plan.nobody') : [
    t(textOf(approval.stand_in) ? 'studio.canvas.what.askStandIn' : 'studio.canvas.what.ask', {
      who: roleWords(textOf(approval.to) || '…'), time: answerTime(t, textOf(approval.deadline) || '…', approval.clock), standIn: roleWords(textOf(approval.stand_in)),
    }),
    textOf(approval.give_up) && t('studio.canvas.plan.giveUp', { time: durationWords(t, textOf(approval.give_up)) }),
  ].filter(Boolean))
  say('budget', t('studio.canvas.row.budget'), budgetOf(t, value.budget, saying))
}

/** Where the browser of a computer may go, what it may do there, and who says yes before anything is sent. */
function computerRows(context: Context, { value }: PictureStep, say: (field: string, label: string, text: string | string[] | null) => void, saying: Speaker): void {
  const { t, titles } = context
  const [browser, ask] = [isFields(value.browser) ? value.browser : {}, isFields(value.ask) ? value.ask : null]
  const words = (list: unknown): string[] | null => (Array.isArray(list) && list.length > 0 ? list.map(textOf) : null)
  const signIn = COMPUTER_SIGN_INS.find((one) => one === browser.sign_in)
  // the line under the title tells the limits, not who works
  say('agent', t('studio.form.label.agent'), usedTitle(context, 'agents', textOf(value.agent) || '…'))
  say('goal', t('studio.form.label.computer_goal'), templateWords(t, textOf(value.goal), titles))
  say('sites', t('studio.canvas.row.sites'), words(browser.sites))
  say('start', t('studio.canvas.row.start'), templateWords(t, textOf(browser.start), titles))
  say('connection', t('studio.canvas.row.through'), textOf(browser.connection))
  say('sign_in', t('studio.canvas.row.signIn'), t(`studio.canvas.computer.signIn.${signIn ?? 'none'}`))
  say('without_asking', t('studio.canvas.row.withoutAsking'), words(browser.without_asking))
  say('files', t('studio.canvas.row.folder'), t(value.files === true ? 'studio.canvas.computer.folder' : 'studio.canvas.computer.noFolder'))
  if (isFields(value.commands)) say('commands', t('studio.canvas.row.commands'), calculates(value.commands as Json, saying))
  say('ask', t('studio.canvas.row.computerAsk'), ask === null ? t('studio.canvas.computer.nobody') : [
    t(textOf(ask.stand_in) ? 'studio.canvas.what.askStandIn' : 'studio.canvas.what.ask', {
      who: roleWords(textOf(ask.to) || '…'), time: answerTime(t, textOf(ask.deadline) || '…', ask.clock), standIn: roleWords(textOf(ask.stand_in)),
    }),
    textOf(ask.give_up) && t('studio.canvas.computer.giveUp', { time: durationWords(t, textOf(ask.give_up)) }),
  ].filter(Boolean))
  say('budget', t('studio.canvas.row.budget'), budgetOf(t, value.budget, saying))
}
const TIME_ROWS: Readonly<Record<string, string>> = { plan: 'studio.canvas.row.planTimeout', computer: 'studio.canvas.row.computerTimeout', workbench: 'studio.canvas.row.computerTimeout' }

/** What the workbench of a step or of an agent is like: what is on it, what it reaches, how much it may, how long its folder stays, and who is asked about another package. */
function benchRows({ t }: Context, { image, network, commands, command_seconds: seconds, processors, memory_mb: memory, disk_mb: disk, keep, ask, repositories, checks }: Fields, saying: Speaker): Row[] {
  const { connection, sites, packages } = isFields(network) ? network : ({} as Fields)
  const most = (given: unknown, usual: number): number => (typeof given === 'number' ? given : usual)
  const usual = USUAL_WORKBENCH
  // the file has seconds, and nobody reads 600 of them
  const inMinutes = (count: number): string => durationWords(t, count % 60 === 0 ? `${count / 60}m` : `${count}s`)
  const asked = isFields(ask) ? ask : null
  const tried = isFields(checks) ? checks : ({} as Fields)
  return [
    { label: t('studio.canvas.row.workbench.image'), text: textOf(image) ? word('image')(image as Json, saying) : '…' },
    ...(Array.isArray(repositories) && repositories.length > 0 ? [
      { label: t('studio.canvas.row.workbench.repositories'), text: repositories.map((one) => repositoryOf(one as Json, saying)) },
      { label: t('studio.canvas.row.workbench.checks'), text: t('studio.canvas.workbench.checks', { count: most(tried.tries, USUAL_TRIES_OF_CHECKS), time: durationWords(t, textOf(tried.within) || USUAL_WAIT_FOR_CHECKS) }) },
    ] : []),
    { label: t('studio.canvas.row.workbench.reaches'), text: !isFields(network) ? t('studio.canvas.workbench.nothing') : [
      ...(Array.isArray(sites) && sites.length > 0 ? [t('studio.canvas.workbench.onlySites', { sites: formatList(sites.map(textOf)) })] : []),
      ...(isFields(packages) ? [t('studio.canvas.workbench.onlyPackages', { packages: packagesOf(packages as Json, saying) })] : []),
      ...(textOf(connection) ? [t('studio.canvas.workbench.through', { connection: textOf(connection) })] : []),
    ] },
    { label: t('studio.canvas.row.workbench.limits'), text: [
      t('studio.canvas.workbench.commands', { count: most(commands, usual.commands), number: formatNumber(most(commands, usual.commands)) }),
      t('studio.canvas.workbench.command', { time: inMinutes(most(seconds, usual.command_seconds)) }),
      t('studio.canvas.workbench.processors', { count: most(processors, usual.processors) }),
      t('studio.canvas.workbench.memory', { size: megabytes(most(memory, usual.memory_mb), saying) }),
      t('studio.canvas.workbench.disk', { size: megabytes(most(disk, usual.disk_mb), saying) }),
    ] },
    { label: t('studio.canvas.row.workbench.keep'), text: textOf(keep) ? durationWords(t, textOf(keep)) : '…' },
    { label: t('studio.canvas.row.workbench.ask'), text: asked === null ? t('studio.canvas.workbench.nobody') : [
      t(textOf(asked.stand_in) ? 'studio.canvas.what.askStandIn' : 'studio.canvas.what.ask', {
        who: roleWords(textOf(asked.to) || '…'), time: answerTime(t, textOf(asked.deadline) || '…', asked.clock), standIn: roleWords(textOf(asked.stand_in)),
      }),
      ...(textOf(asked.give_up) ? [t('studio.canvas.workbench.giveUp', { time: durationWords(t, textOf(asked.give_up)) })] : []),
    ] },
  ]
}

/** The fields that stand in the first sentence about a step already. */
const FACT_FIELDS: Readonly<Record<string, readonly string[]>> = {
  each: ['items', 'at_once', 'max'], repeat: ['until', 'max'], wait: ['for', 'until', 'event'], code: ['function', 'connection'], remember: ['name', 'only_if', ...REMEMBER_WAYS], 'keep-in-knowledge': ['connection', 'items', 'key', 'look', 'take_out'], end: ['result', 'state'],
  'write-file': ['template', 'rows', 'as'], protect: ['do', 'key'], improve: ['agent', 'good_from', 'at_once', 'max'], plan: ['agent', 'at_once', 'max'], computer: ['browser'],
}

/** What the search looks at. */
export const searchText = (context: Context, step: PictureStep): string =>
  [step.id, step.title, kindWord(context.t, step), ...factsInWords(context, step).map(({ text }) => text)].join('\n')
