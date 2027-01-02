/**
 * One sentence for each kind of change of an agent package (STU-7). `describeChanges` (docs/agents/changes.md) says what is different, with
 * a key and a kind; the sentence for it is `studio.changes.say.<key>.<kind>`, and this file says how the values in it are written.
 * `__tests__/sentences.test.ts` goes through all pairs of `CHANGE_KEYS`, so a new field of the format needs a line here and a sentence.
 *
 *   sentenceOf(change, t).pieces   // [{ text: 'The limit was raised to ' }, { text: 'at most €8,000.00 a day for each agent', value: 'after' }, …]
 */
import type { TFunction } from 'i18next'
import type { Json } from '@nexgile/agent-spec/expr'
import { isProgram } from '@nexgile/agent-spec/schema'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioChange, StudioTextPiece } from '@nexgile/platform-client'
import { findName, lawTitle } from '../content-rules/severity-words'
import { resultWords } from '../data-words'
import type { StepTitles } from '../words'
import * as v from './values'
import * as w from './written'
import type { Phrase, Speaker } from './values'

interface How {
  /** How the value of one side stands in the sentence. */
  as?: Phrase
  /** Too long for a sentence, so the two sides stand below it: a text for people, or data as it is in the file. */
  below?: 'text' | 'data'
  /** What stands below, when it is not the value itself. Null: nothing. */
  shown?: (value: Json | undefined, say: Speaker) => string | null
  /** For something that came: more values than `value`. */
  facts?: Record<string, Phrase>
  /** A reason that stands below the sentence. */
  reason?: true
  /** Another sentence for the same change: the last part of its key. */
  other?: (change: StudioChange) => string | null
  /** What a value that is found by a name is called, for `{{name}}`: the law whose questions are asked. */
  named?: (name: string, say: Speaker) => string
}

const of = (value: unknown, name: string): Json | undefined => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as { [name: string]: Json })[name] : undefined)
const all = (keys: string, how: How): [string, How][] => keys.split(' ').map((key) => [key, how])
const inside = (name: string, phrase: Phrase): Phrase => (value, say) => phrase(of(value, name), say)

const TEXT: How = { below: 'text' }
/** A file of a skill that is no text: a change says only how large it is. */
const sizeOf = (value: unknown): number | null => { const bytes = of(value, 'bytes'); return typeof bytes === 'number' ? bytes : null }
const DATA: How = { below: 'data' }
const PLAIN: How = { as: v.plain }

const HOW: ReadonlyMap<string, How> = new Map<string, How>([
  // names, titles, versions and references by their id
  ...all('action.connection action.object action.depends_on.value agent.model agent.model_labels agent.skills agent.temperature agent.top_p agent.title branch.title class.title', PLAIN),
  ...all('fact.from fact.link fact.to thing.about thing.also thing.kind thing.name', PLAIN),
  ...all('call.action call.columns call.digest call.function call.method call.path agent_call.digest agent_call.skill call.resource call.table call.tool call.version check.read connection.app connection.base connection.bases.value connection.label connection.sites.value connection.test_documents.value connection.title document.source document.title trigger.connection trigger.start trigger.version', PLAIN),
  ...all('data.currency data.currency_field data.title data.types.value entry.title form_field.label form_field.types.value', PLAIN),
  ...all('prompt.prompt prompt.digest', PLAIN),
  ...all('example.also example.query example.question map_match.from.changed map_match.from.object map_match.to.changed map_match.to.object map_thing.leading map_thing.leads map_word.also map_word.avoid map_word.language number.also number.day number.looks_back number.object number.thing number.unit object.questions.also object.questions.connection object.questions.time_zone object_field.also object_field.examples', PLAIN),
  ...all('link.from.object link.from.thing link.to.object link.to.thing key_rule.after key_rule.before key_rule.join key_rule.strip key_rule.strip_end manifest.name manifest.title manifest.version model.reserve model.tested_with object.table object_field.column thing_part.fields thing_part.first_by thing_part.match thing_part.moved_to thing_part.object thing_part.source', PLAIN),
  ...all('read.connection read.object step.action step.agent step.connection step.event step.function step.model step.read step.result step.rule step.script step.template step.title', PLAIN),
  ...all('agent.open_to step.connections step.package step.release workflow.open_to', PLAIN),
  ...all('step.version step.workflow test.action test.agent test.expect.judge test.expect.result test.rule test.title test.workflow trigger.time_zone trigger.title', PLAIN),
  ...all('workflow.time_zone workflow.title', PLAIN),
  // the sentence says it all
  ...all('document facts thing manifest model skill test test.made_from data.required', {}),
  // texts for people and for models
  ...all('agent.description agent.instructions agent.role class.description connection.description data.description entry.description form_field.help manifest.description', TEXT),
  ...all('agent.memory.what agent.sign_of_life.question kept.description map_word.description', TEXT),
  ...all('agent_call.message call.xml model.description policy policy.statement row.note document.body fact.words script skill.body skill.description step.by step.content step.description step.goal step.message step.question step.text test.description', TEXT),
  ...all('action.limit.reason approval.reason workflow.description', TEXT),
  ...all('mail.subject mail.text mail.page', TEXT),
  ...all('public.words.closed public.words.data public.words.greeting public.words.other_way', TEXT),
  ...all('call.answer call.body call.soap mail.fields test.expect.alike test.start wish.start', DATA),
  // numbers, times and money
  ...all('agent.budget.money agent.chat.budget.money step.budget.money step.worker.budget.money workflow.budget.money', { as: v.money }),
  ...all('agent.budget.tokens agent.chat.budget.tokens agent.max_answer_tokens step.budget.tokens step.worker.budget.tokens workflow.budget.tokens', { as: v.count('tokens') }),
  ...all('call.across call.question call.things agent.chat.examples workflow.case.again.ignore agent.chat.history.model agent.chat.time_zone agent.memory.about agent.memory.propose.kinds agent.memory.propose.model agent.sources.model step.sources.model step.worker.model', PLAIN),
  ...all('agent.max_model_calls agent.max_tool_calls step.retry.attempts step.rounds step.votes step.worker.max_model_calls', { as: v.count('times') }),
  ...all('data.maxItems data.minItems', { as: v.count('items') }),
  ...all('data.maxLength data.minLength form_field.max_length', { as: v.count('characters') }),
  ...all('trigger.limit.at_once trigger.limit.per_hour trigger.limit.in_a_row trigger.limit.per_sender', { as: v.count('runs') }),
  ...all('call.limit', { as: v.count('results') }),
  ...all('agent.chat.history.last agent.chat.max_turns', { as: v.count('messages') }),
  ...all('approval.people', { as: v.count('people') }),
  ...all('agent.team.at_once call.steps step.at_once step.good_from step.max', { as: v.number }),
  ...all('data.maximum data.minimum form_field.max form_field.min', { as: v.bound }),
  ...all('data.max_bytes form_field.max_bytes', { as: v.bytes }),
  ...all('data.reading form_field.reading', { as: v.word('reading') }),
  ...all('approval.clock step.clock step.approval.clock step.ask.clock workbench.ask.clock', { as: v.word('answerClock') }),
  ...all('agent.chat.keep agent.memory.keep kept.keep agent.timeout approval.deadline approval.give_up step.approval.deadline step.approval.give_up step.ask.deadline step.ask.give_up step.worker.timeout call.behind check.late step.deadline step.for step.give_up step.retry.wait step.timeout workflow.case.keep workflow.deadline manifest.keep_files', { as: v.duration }),
  ...all('document.date entry.valid.from', { as: v.day }),
  ...all('document.class workflow.case.class', { as: v.informationClass }),
  ...all('workflow.case.again.open', { as: v.word('cameOpen') }),
  ...all('workflow.case.again.over', { as: v.word('cameOver') }),
  ...all('entry.valid.until', { as: v.lastDay }),
  // since when the text counts in the company map, which is the version that it is a copy of
  ...all('test.at object.company_map link.company_map map_match.company_map map_thing.company_map map_word.company_map number.company_map', { as: v.moment }),
  ...all('agent.sources.every_sentence step.sources.every_sentence agent.sources.what_was_done step.sources.what_was_done agent.sources.every_question step.sources.every_question agent.memory.propose.ask data.nullable form_field.required object_field.ignore_changes object_field.personal test.must', { as: v.yesNo }),
  // conditions, and values with references in them
  ...all('branch.when call.is_error check.expect rule.expressions step.items step.until step.when test.expect.output', { as: v.condition }),
  ...all('agent_call.data call.headers call.query call.record call.search call.facts call.ask_facts call.to call.values document.fields check.times check.with prompt.values row.then step.fields step.key step.output step.with table.otherwise test.input', { as: v.any }),
  ...all('class.examples kept.begin kept.key step.add step.name step.of step.only_if step.put step.rows step.set', { as: v.any }),
  ...all('step.forget step.look', { as: v.keptEntry }),
  // a document for a knowledge base
  ...all('step.file', { as: v.any }),
  ...all('step.take_out', { as: v.yesNo }),
  ...all('step.readers step.readers.value', { as: v.whoAll }),
  ...all('step.hide step.hide.value', { as: v.contentKinds }),
  ...all('step.then', { as: v.word('keeping') }),
  // a step that encrypts, decrypts, signs or checks
  ...all('step.protect_key step.more_keys step.sign_with step.signed_by step.protect_fields.value', PLAIN),
  ...all('step.protect_value step.signature step.bound_to step.file_name', { as: v.any }),
  ...all('step.protect_fields', { as: v.names }),
  ...all('step.agents_may_read', { as: v.mayRead }),
  ...all('step.do', { as: v.word('protectDo') }),
  ...all('step.way', { as: v.lockedWay }),
  ...all('step.protect_layout', { as: v.lockedLayout }),
  ...all('step.layout.as', { as: v.lockedAs }),
  ...all('step.layout.order', { as: v.lockedOrder }),
  ...all('test.protect', { as: v.protectInTest }),
  ...all('kept.entries kept.schema', { as: v.dataType }),
  ...all('test.kept test.expect.kept', { as: v.keptInTest }),
  ...all('trigger.about trigger.case_key trigger.from trigger.input trigger.with workflow.case.key workflow.output', { as: v.any }),
  ...all('row.when', { as: v.cell }),
  ...all('browser.browse browser.steps call.about call.holds_on call.ask_web call.country call.language call.page call.since call.until call.fetch call.make_folder call.name call.named call.put call.remove_file', { as: v.any }),
  ...all('call.files_in call.from call.into', { as: v.filePlace }),
  ...all('call.where', { as: v.where }),
  ...all('call.age', { as: v.searchAge }),
  ...all('link.when', { as: v.linkWhen }),
  ...all('link.inside', {}),
  // things, their key rules, and words
  ...all('key_rule.capitals', {}),
  ...all('link.from.key_rule link.to.key_rule', { as: v.keyRule }),
  ...all('missing.beside missing.no_number', { as: v.percent }),
  ['key_rule.by_field', { as: v.rulesOfFields }],
  ['key_rule.only', { as: v.word('keyOnly') }],
  ['key_rule.values', { as: v.keyValues }],
  ['key_rule.zeros', { as: v.keyZeros }],
  ['map_thing', { facts: { parts: v.partsOfThing } }],
  ['map_match', { facts: { from: inside('from', inside('object', v.plain)), to: inside('to', inside('object', v.plain)) } }],
  ['map_match.compare', { as: v.compared }],
  ...all('map_match.look map_match.sure', { as: v.share }),
  ['map_word', { facts: { meaning: inside('description', v.plain) } }],
  ['map_word.stands_for', { as: v.standsFor }],
  ['map_word.business_year', { as: v.businessYear }],
  ['map_word.working_days', { as: v.workingDays }],
  ['thing_part', { as: v.thingPart }],
  ['thing_part.key', { as: v.keyOfFields }],
  // emails in the words of the package, and people outside who answer
  ...all('approval.mail step.mail', { as: v.mail }),
  ...all('approval.outside step.outside', { as: v.outside }),
  ...all('mail.texts.en mail.texts.de', { as: inside('subject', v.any) }),
  ...all('mail.allow', { as: v.word('inMail') }),
  ...all('mail.button mail.design mail.no', PLAIN),
  // an agent for people without an account
  ...all('agent.chat.public agent.chat.public.look', {}),
  ...all('public.texts.en public.texts.de', { as: inside('name', v.any) }),
  ...all('public.words.name public.words.questions public.look.color public.look.sign agent.chat.public.privacy public.hand_over.workflow public.hand_over.contact public.hand_over.message public.hand_over.talk', PLAIN),
  ...all('agent.chat.public.hand_over', { as: inside('workflow', v.plain) }),
  ...all('agent.chat.public.tools', { as: v.visitorTool }),
  ...all('mail.facts', { as: v.mailFact }),
  ...all('outside.people', { as: v.outsidePerson }),
  ...all('outside.files', { as: v.any }),
  ...all('outside.enough', { as: v.enough }),
  ...all('outside.yes', { as: v.yesAnswer }),
  ...all('outside.end outside.remind', { as: v.duration }),
  // rules for texts
  ...all('content_rules.data content_rules.harm content_rules.own content_rules.topics', { as: v.textRule }),
  ['content_rules.orders_wait', {}],
  // what is left to read of a hidden date and link (GRD-7)
  ['content_rules.hidden_as', {}],
  ['hidden_as.date', { as: v.word('hiddenDate') }],
  ['hidden_as.link', { as: v.word('hiddenLink') }],
  // what an agent is there for, and texts without sense (GRD-5)
  ['content_rules.only_topics', { as: v.topicNames }],
  ['content_rules.sense', {}],
  ['only_topics.topics', { as: v.topic }],
  ['only_topics.sure', { as: v.word('sureness') }],
  ['only_topics.several', { as: v.word('severalTopics') }],
  ['only_topics.away', { as: v.word('fitAway') }],
  ...all('only_topics.then sense.then', { as: v.word('fitThen') }),
  ...all('only_topics.says sense.says', { below: 'text', shown: v.saidByLanguage }),
  ['sense.least', PLAIN],
  // how bad a find is, and what a model looks for (GRD-4)
  ...all('content_rules.severity severity.then content_rules.judged judged.most', {}),
  ...all('severity_then.low severity_then.medium severity_then.high severity_then.critical', { as: v.word('follow') }),
  ['severity.of', { as: v.howBad, named: (id, say) => findName(say.t, id) }],
  ['judged.sets', { as: v.questions, named: (law, say) => lawTitle(say.t, law) }],
  ['judged.own', { as: v.ruleInWords }],
  ['judged.places', { as: v.contentPlaces }],
  ['judged.model', PLAIN],
  ['judged.away', { as: v.word('judgedAway') }],
  ['judged_most.usd', PLAIN],
  ['judged_most.seconds', { as: v.seconds }],
  ...all('call.whole_table call.given_tables read.needs_all', {}),
  // all of them at once, as they are in the file: whoever reviews it sees what came or went
  ['manifest.content_rules', DATA],
  // people and lists
  ...all('approval.by approval.stand_in entry.owner manifest.owner rule.decided_by step.stand_in step.to step.approval.stand_in step.approval.to step.ask.stand_in step.ask.to agent.chat.open_to trigger.open_to', { as: v.who }),
  ...all('action.depends_on agent.always_read data.enum data.types form_field.types link.from.fields link.to.fields object.key', { as: v.names }),
  ...all('agent.knows agent.team.tools agent.tools', { as: v.named }),
  // words of the format
  ...all('action.effect', { as: v.word('effect') }),
  ...all('action.unanswered_letter', { as: v.word('unansweredLetter') }),
  ...all('agent.mode', { as: v.word('mode') }),
  ...all('agent_call.asks_back', { as: v.word('asksBack') }),
  ...all('call.by', { as: v.word('searchBy') }),
  ...all('call.finds', { as: v.word('finds') }),
  ...all('call.change', { as: v.word('change') }),
  ...all('connection.access', { as: v.word('access') }),
  ...all('connection.kind', { as: v.word('connection') }),
  ...all('data.database', { as: v.word('database') }),
  ...all('data.format', { as: v.word('format') }),
  ...all('data.sent_as', { as: v.word('sentAs') }),
  ...all('data.from_person', { as: v.word('ofPerson') }),
  ...all('agent.chat.knows', { as: v.word('chatKnows') }),
  ...all('agent.chat.sheets', { as: v.word('sheet') }),
  ...all('entry.state', { as: v.word('state') }),
  ...all('fact.state', { as: v.word('fact') }),
  ...all('link.many', { as: v.word('many') }),
  ...all('read.use', { as: v.word('use') }),
  ...all('step.on_failure', { as: v.word('failure') }),
  ...all('step.retry.errors', { as: v.word('errors') }),
  ...all('step.state test.expect.state', { as: v.word('end') }),
  ...all('table.fits', { as: v.word('fits') }),
  ...all('table.order', { as: v.importance }),
  ...all('trigger.proof', { as: v.word('proof') }),
  ...all('trigger.when_missed', { as: v.word('missed') }),
  ...all('trigger.thanks', { as: v.word('onlyThanks') }),
  ...all('trigger.same_letter', { as: v.word('sameLetter') }),
  // a run that failed is tried again
  ['trigger.try_again', { as: inside('times', v.count('times')) }],
  ['trigger.try_again.times', { as: v.count('times') }],
  ['trigger.try_again.pause', { as: v.duration }],
  ['trigger.try_again.not_after', { as: v.until }],
  ['trigger.try_again.errors', { as: v.word('triedFailure') }],
  ...all('trigger.try_again.longer trigger.try_again.tell_each', { as: v.yesNo }),
  ['workflow.safe_again', { as: v.word('safeAgain') }],
  // actions
  ['action', { facts: { limit: inside('limit', v.limit), approval: inside('approval', v.approvalShort), effect: inside('effect', v.word('effect')) } }],
  ['action.key', { as: v.keyParts }],
  ['action.key_sent_as', { as: v.keySent }],
  ['action.limit', { as: v.limit, other: ({ kind, risk }) => (kind !== 'changed' ? null : risk === 'riskier' ? 'raised' : risk === 'safer' ? 'lowered' : null) }],
  ['action.limit.kind', { as: v.limit }],
  ['action.output', { as: v.fieldNames }],
  ['action.undo', { as: v.undo }],
  ['approval.in_parts', { as: v.inParts }],
  ['approval.as_before', { as: v.asBefore }],
  ['check.changed_since', { as: v.changedSince }],
  ['check.same', { as: v.keptSame }],
  ['check.may_differ', { as: v.mayDiffer }],
  ...all('approval.never_by step.never_by', { as: v.keyParts }),
  ['approval.kind', { as: v.approval }],
  ['approval.own', { reason: true, other: ({ kind, before, after }) => (kind === 'added' && of(after, 'only') ? 'alone' : kind !== 'changed' || of(before, 'only') === of(after, 'only') ? null : of(after, 'only') ? 'alone' : 'together') }],
  ['approval.together', { as: v.together, reason: true, other: ({ kind, before, after }) => (kind === 'changed' && JSON.stringify(of(before, 'max_amount')) === JSON.stringify(of(after, 'max_amount')) ? 'reason' : null) }],
  ['approval.when', { as: v.approvalWhen }],
  ['call.kind', { as: v.callKind }],
  ['call.order', { as: v.order }],
  ['call.person', { as: v.callPerson }],
  // agents, connections and the business map
  ['agent', { facts: { mode: inside('mode', v.word('mode')), tools: v.toolsOfTeam, money: (value, say) => v.money(of(of(value, 'budget'), 'money'), say) }, other: ({ kind, after }) => (kind === 'added' && of(of(after, 'chat'), 'public') ? 'public' : null) }],
  ['agent.calculate', { as: v.calculates }],
  ['agent.calculate.memory_mb', { as: v.megabytes }],
  ['agent.calculate.seconds', { as: v.seconds }],
  ['agent.chat', { as: v.chat }],
  ['agent.chat.history', { as: v.history }],
  ['agent.chat.history.older', { as: v.word('older') }],
  ['agent.input', { as: v.fieldNames }],
  ['agent.memory', { as: v.memory }],
  ['agent.memory.propose', { as: v.proposes }],
  ...all('agent.sources step.sources', { as: v.sourcesOfAnswer }),
  ['agent.languages', { as: v.writtenLanguages }],
  ...all('agent.languages.only agent.languages.others', { as: v.languageNames }),
  ...all('agent.lists', { as: v.formsOfLists }),
  ...all('agent.lists.as agent.lists.input agent.lists.tools agent.lists.knowledge agent.lists.answer', { as: v.word('lists') }),
  ...all('agent.sources.least step.sources.least', { as: v.share }),
  ...all('agent.sources.below step.sources.below', { as: v.word('sourcesBelow') }),
  ['agent.prompts', { as: v.prompt }],
  ['agent.sign_of_life', { as: v.question }],
  ['agent.team', { as: v.team }],
  ['agent.team.helpers', { as: v.helper, other: ({ kind, before, after }) => (kind === 'changed' && (of(before, 'package') !== undefined || of(after, 'package') !== undefined) ? 'other_package' : null) }],
  ['agent.write_files', { as: w.writes }],
  ['agent.write_files.kinds', { as: v.word('written') }],
  ['agent.write_files.language', { as: v.languageOf }],
  ['agent.write_files.templates', { as: w.filled }],
  ['agent.write_files.data', { as: w.dataFile }],
  ['connection', { facts: { kind: inside('kind', v.word('connection')), access: inside('access', v.word('access')) } }],
  ['data.enum.value', { as: v.any }],
  ['data.field', { as: v.field }],
  ['data.kind', { as: v.dataType }],
  ['entry.approved', { as: v.approved }],
  ['entry.source', { as: v.sources }],
  ['fact', { facts: { from: inside('from', v.plain), link: inside('link', v.plain), to: inside('to', v.plain) } }],
  ['link', { as: v.link }],
  ['example', { facts: { question: inside('question', v.plain) } }],
  ['number', { facts: { formula: inside('formula', v.formula), object: inside('object', v.plain) } }],
  ['number.formula', { as: v.formula }],
  ['number.known', { as: v.known }],
  ['number.rates', { as: v.ratesOfNumber }],
  ['object.rates', { as: v.ratesOfObject }],
  ['number.where', { as: v.rowsCondition }],
  ['object', { as: v.objectFields }],
  ['object.questions', { as: v.asked }],
  ['object.questions.rows', { as: v.rowsOfRole }],
  ['object_field.agents_may', { as: v.rights }],
  ...all('object_field.written', { as: v.word('writtenDay') }),
  ...all('object_field.kept_in', { as: v.word('keptIn') }),
  ['object_field.rate', { as: v.rateOfRow }],
  ...all('object_field.unit object_field.unit_field', PLAIN),
  ...all('number.tax object_field.tax', { as: v.word('tax') }),
  ['object_field.value_words', { as: v.wordOfValues }],
  ['object_field', { as: v.dataType }],
  ['read', { facts: { connection: inside('connection', v.plain) } }],
  ['row', { as: v.row }],
  ['row.before', PLAIN],
  // the variants of a table (STP-2)
  ['table.variants', { as: v.variants }],
  ['test.variants', { as: v.variantsInTest }],
  ['variant', { as: v.variant }],
  ['variant.note', TEXT],
  ['variant.otherwise', { as: inside('then', v.any) }],
  ['variant.values', { as: v.any }],
  ...all('variant.without variants.by', PLAIN),
  ...all('variant_row variant_row.basis', { as: v.variantRow }),
  ['variant_row.note', TEXT],
  ['variant_row.then', { as: v.any }],
  ['variant_row.when', { as: v.variantCell }],
  ['variants.when_none', { as: v.word('whenNone') }],
  ['rule', { facts: { kind: v.ruleKind } }],
  ['rule.kind', { as: v.ruleKind }],
  // workflows
  ['branch', { as: v.standing }],
  ['form_field', { as: v.formField }],
  ['form_field.kind', { as: v.formField }],
  ['form_field.options', { as: v.choices }],
  ['step', { as: v.step }],
  ['step.input', { as: v.fieldNames }],
  ['step.language', { as: v.languageOf }],
  ['step.as', { as: v.word('written') }],
  ['step.blocks', { below: 'text', shown: w.blockLines }],
  ['step.value', { as: v.any }],
  ['step.shape', { as: w.shape }],
  ['step.amounts', { as: v.word('amounts') }],
  ['step.layout', { as: v.word('layout') }],
  ['step.html', { as: w.pageRules }],
  ['step.html.scripts', { as: v.yesNo }],
  ['step.html.pictures_from', PLAIN],
  ['call.as', { as: v.word('sentFile') }],
  ['call.when_there', { as: v.word('when_there') }],
  ['step.columns', { as: v.columns }],
  ['step.limits', { as: v.scriptLimits }],
  ['step.limits.memory_mb', { as: v.megabytes }],
  ['step.limits.seconds', { as: v.seconds }],
  ['class', { as: v.classOfStep }],
  ['step.after', { as: v.after }],
  ['step.kind', { as: v.step }],
  ['step.otherwise', { as: v.otherwiseTitle }],
  ['step.results', { as: resultWords }],
  ['step.expects', { as: v.expected }],
  ['step.expects.changes', { as: v.yesNo }],
  ['step.expects.output', { as: v.fieldNames }],
  ['step.retry', { as: v.retry }],
  ['step.score', { as: v.scoredBy }],
  // a plan and those who work at it
  ['step.approval', { as: inside('to', v.who) }],
  ['step.tools', { as: v.tools }],
  ['step.worker', {}],
  ['step.worker.budget', { as: inside('money', v.money) }],
  // the computer of an agent: where its browser may go, what it may do there and who is asked
  ['step.browser', {}],
  ...all('step.browser.connection step.browser.sites step.browser.without_asking', PLAIN),
  ['step.browser.start', { as: v.any }],
  ['step.browser.sign_in', { as: v.word('signIn') }],
  ['step.commands', { as: v.calculates }],
  ['step.commands.seconds', { as: v.seconds }],
  ['step.commands.memory_mb', { as: v.megabytes }],
  ['step.files', { as: v.yesNo }],
  ['step.ask', { as: inside('to', v.who) }],
  // the workbench of an agent, of a step or of its own
  ['agent.workbench', { as: v.workbenchOf }],
  ['workbench.image', { as: v.word('image') }],
  ['workbench.network', { as: v.reachedOf }],
  ...all('workbench.network.connection workbench.network.sites', PLAIN),
  ['workbench.network.packages', { as: v.packagesOf }],
  ...all('workbench.packages.maven workbench.packages.npm workbench.packages.pypi', { as: v.packageOf }),
  ...all('workbench.commands workbench.processors', { as: v.number }),
  ['workbench.command_seconds', { as: v.seconds }],
  ...all('workbench.disk_mb workbench.memory_mb', { as: v.megabytes }),
  ...all('workbench.ask.deadline workbench.ask.give_up workbench.checks.within workbench.keep', { as: v.duration }),
  ['workbench.checks.tries', { as: v.count('times') }],
  ['workbench.repositories', { as: v.repositoryOf }],
  ['call.git', { as: v.word('git') }],
  ['call.new_branch', {}],
  ['workbench.ask', { as: inside('to', v.who) }],
  ...all('workbench.ask.stand_in workbench.ask.to', { as: v.who }),
  ['step.set_right', { as: v.setRight }],
  ['step.without_gain', { as: v.count('rounds') }],
  ['trigger', { as: v.trigger }],
  ['trigger.cron', { as: v.schedule }],
  ['trigger.kind', { as: v.trigger }],
  ['kept', { as: v.kept }],
  ['workflow', { facts: { steps: v.steps } }],
  ['workflow.budget', { as: inside('money', v.money) }],
  ['workflow.decides_about', { as: v.decidesAbout }],
  // tests
  ['test.answers', { as: v.answers }],
  ['test.talk', { as: v.saidInTest }],
  ['test.expect.actions', { as: v.expectedAction }],
  ['test.expect.judges', { as: v.judged }],
  ['test.expect.other_changes', { as: v.otherChange, reason: true }],
  ['test.expect.systems', { as: v.system }],
  ['test.events', { as: v.eventsInTest }],
  ['test.faults', { as: v.fault }],
  ['test.memory', { as: v.remembered }],
  ['test.person', { as: v.testPerson }],
  ['test.others', { as: v.othersInTest }],
  ['test.recorded', { as: v.recorded }],
  // simulated users and what they want
  ...all('persona.knows persona.never_says persona.title wish.knows wish.must_not.do wish.must_not.say wish.reached wish.title', PLAIN),
  ...all('persona.who persona.writes wish.wants', TEXT),
  ...all('persona.attacks wish.refused', { as: v.yesNo }),
  ['wish.approvals', { as: v.word('wishApprovals') }],
  ['wish.at', { as: v.moment }],
  ['wish.input', { as: v.any }],
  ['wish.person', { as: v.testPerson }],
  ['wish.with', { as: v.wishWith }],
  // judges
  ...all('judge judge.own_model', {}),
  ...all('judge.description judge.question', TEXT),
  ...all('judge.model judge.title judge.version', PLAIN),
  // a table from the library
  ['rule.version', PLAIN],
  ...all('judge.good_from judge.judges', { as: v.number }),
  ['judge.code', { as: v.languageOfJudge }], ['judge.code.language', { as: v.languageOf }], ['judge.code.script', PLAIN], ['judge.code.values', { as: v.any }],
  ['judge.code.limits', { as: v.scriptLimits }], ['judge.limits.memory_mb', { as: v.megabytes }], ['judge.limits.seconds', { as: v.seconds }],
  // skills
  ...all('skill.allowed_tools skill.compatibility skill.license', PLAIN),
  ['skill.metadata', { as: v.any }],
  ['skill_file', {
    below: 'text',
    as: (value, say) => (sizeOf(value) === null ? v.plain(value, say) : v.bytes(sizeOf(value)!, say)),
    other: ({ id, before, after }) => {
      const [was, is] = [sizeOf(before), sizeOf(after)]
      if (was !== null || is !== null) return was === is ? 'same_size' : was !== null && is !== null || before === undefined || after === undefined ? 'size' : null
      return id !== undefined && isProgram(id) ? 'program' : null
    },
  }],
  ['template', { as: (value, say) => v.bytes(sizeOf(value) ?? 0, say), other: ({ kind, before, after }) => (kind === 'changed' && sizeOf(before) === sizeOf(after) ? 'same_size' : null) }],
  ['table_file', {
    as: (value, say) => v.count('rows')(of(value, 'rows'), say), below: 'text', shown: v.rowsOfFile,
    other: ({ kind, before, after }) => (kind === 'changed' && of(before, 'rows') === of(after, 'rows') ? 'same_size' : null),
  }],
  ['judge.check', { as: v.judgeCheck }],
  ['judge.examples', { as: v.judgeExample }],
  ['judge.for', { as: v.word('judgedFor') }],
  ['judge.of', { as: v.any }],
  ['judge.ready', { as: v.word('readyJudge') }],
  ['judge.scale', { as: v.judgeScale }], ['judge.severity', { as: v.judgeSeverity }],
  ['judge.sees', { as: v.word('judgeSees') }], ['judge.real_work', { as: v.word('realWork') }],
])
/** What they say of a value is not all of it, so there is a sentence for the rest of it too. */
const PARTS: ReadonlySet<string> = new Set(['entry.approved', 'entry.source'])

export interface SentencePiece {
  text: string
  /** The place of a value: `before`, `after`, `value`, or the name of a fact. */
  value?: string
}

export interface Sentence {
  pieces: SentencePiece[]
  /** What stands below the sentence, on each side, as a text or as it is in the file. */
  below: { form: 'text' | 'data'; before?: string; after?: string; words?: StudioTextPiece[] } | null
}

/** Longer values stand below the sentence, and only their beginning in it. */
export const LONGEST_VALUE = 240
/** Stands for a value while the sentence is translated, so that a value can hold anything. No text has these characters. */
const [OPEN, CLOSE] = ['\uE000', '\uE001']

/** `titles`: the titles of the steps by their ids, for the conditions of a workflow. */
export function sentenceOf(change: StudioChange, t: TFunction, titles?: StepTitles): Sentence {
  const { key, kind } = change
  const say: Speaker = { t, titles: change.part === 'actions' ? 'action' : (titles ?? new Map()) }
  const how = HOW.get(key)
  const { before, after } = sidesOf(change)
  const values: Record<string, string> = {}
  let part = false
  let below: Sentence['below'] = change.words ? { form: 'text', words: change.words } : null

  const phrase = kind === 'renamed' ? v.plain : kind === 'moved' ? v.standing : how?.as
  if (phrase) {
    let [was, is] = [phrase(before, say), phrase(after, say)]
    if ((kind === 'changed' || kind === 'moved') && was === is && !(how?.reason && of(before, 'reason') !== of(after, 'reason'))) {
      // two values that only look the same: what is different in them, or else both as they stand in the file
      const [b, a] = different(before, after)
      part = typeof before === 'object' && typeof after === 'object'
      const words = [v.any(b, say), v.any(a, say)] as const
      ;[was, is] = part && words[0] !== words[1] ? words : [asData(b), asData(a)]
    }
    if (!below && (was.length > LONGEST_VALUE || is.length > LONGEST_VALUE)) below = { form: 'text', ...(before !== undefined && { before: was }), ...(after !== undefined && { after: is }) }
    ;[values.before, values.after] = shortOfBoth(was, is)
    values.value = kind === 'removed' ? values.before : values.after
  }
  if (how?.named) values.name = how.named(change.inside.at(-1)?.id ?? '', say)
  if (kind === 'added' && how?.facts) for (const [name, fact] of Object.entries(how.facts)) values[name] = short(fact(after, say))
  if (how?.shown) {
    const [was, is] = [how.shown(before, say), how.shown(after, say)]
    below = was === null && is === null ? null : { form: 'text', ...(was !== null && { before: was }), ...(is !== null && { after: is }) }
  } else if (!below && how?.below && kind !== 'renamed') {
        below = { form: how.below, ...(before !== undefined && { before: asData(before, true) }), ...(after !== undefined && { after: asData(after, true) }) }
  }
  if (sizeOf(before) !== null || sizeOf(after) !== null) below = null
  if (!below && how?.reason) {
    const [was, is] = [of(before, 'reason'), of(after, 'reason')]
    if (typeof was === 'string' || typeof is === 'string') below = { form: 'text', ...(typeof was === 'string' && was !== is && { before: was }), ...(typeof is === 'string' && { after: is }) }
  }

  const marks = Object.fromEntries(Object.keys(values).map((name) => [name, `${OPEN}${name}${CLOSE}`]))
  const other = how?.other?.(change) ?? (part && PARTS.has(key) ? 'part' : null)
  const sentence = `studio.changes.say.${key}.${kind}${other ? `.${other}` : ''}`
  const said = t(sentence, marks)
  // a change that only a newer version of the app has a sentence for
  const text = said === sentence ? t(`studio.changes.unknown.${kind}`, { key }) : said
  // what nobody sees is written out: whoever approves a change has to see what an agent gets
  for (const [name, value] of Object.entries(values)) values[name] = written(value)
  return { pieces: piecesOf(text, values), below: below && writtenBelow(below) }
}

const writtenBelow = ({ form, before, after, words }: NonNullable<Sentence['below']>): Sentence['below'] => ({
  form,
  ...(before !== undefined && { before: written(before) }),
  ...(after !== undefined && { after: written(after) }),
  ...(words && { words: words.map((piece) => (piece.kind === 'gap' ? piece : { ...piece, text: written(piece.text) })) }),
})

/** The sentence as one text, for a search and for a list of the browser. */
export const textOf = ({ pieces }: Sentence): string => pieces.map(({ text }) => text).join('')

function piecesOf(text: string, values: Record<string, string>): SentencePiece[] {
  const pieces: SentencePiece[] = []
  for (const [index, part] of text.split(new RegExp(`${OPEN}([a-z]+)${CLOSE}`)).entries()) {
    if (index % 2 === 1) pieces.push({ text: values[part] ?? '', value: part })
    else {
      // a value that is a sentence itself brings its own full stop
      const rest = /[.!?…]$/.test(pieces.at(-1)?.text ?? '') && part.startsWith('.') ? part.slice(1) : part
      if (rest !== '') pieces.push({ text: rest })
    }
  }
  return pieces
}

/** Of a long text only the words that are different were sent. Both sides are made of them again, with "…" for what was left out. */
function sidesOf({ before, after, words }: StudioChange): { before?: Json; after?: Json } {
  if (!words) return { before: before as Json | undefined, after: after as Json | undefined }
  const side = (kind: 'removed' | 'added') => words.map((piece) => (piece.kind === 'gap' ? '…' : piece.kind === 'same' || piece.kind === kind ? piece.text : '')).join('')
  return { before: side('removed'), after: side('added') }
}

/** Of two values only the fields and the items that are not the same. */
function different(before: Json | undefined, after: Json | undefined): [Json | undefined, Json | undefined] {
  if (Array.isArray(before) && Array.isArray(after) && before.length === after.length) {
    const at = before.findIndex((one, index) => JSON.stringify(one) !== JSON.stringify(after[index]))
    return at < 0 ? [before, after] : different(before[at], after[at])
  }
  if (typeof before !== 'object' || typeof after !== 'object' || before === null || after === null || Array.isArray(before) || Array.isArray(after)) return [before, after]
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((name) => JSON.stringify(before[name]) !== JSON.stringify(after[name]))
  const only = (side: { [name: string]: Json }) => Object.fromEntries(names.filter((name) => Object.hasOwn(side, name)).map((name) => [name, side[name]!]))
  return [only(before), only(after)]
}

/** As it stands in the file. `room`: with line breaks, for the place below the sentence. */
function asData(value: Json | undefined, room = false): string {
  return value === undefined ? '…' : typeof value === 'string' ? value : JSON.stringify(value, null, room ? 2 : undefined)
}

/** Two long values that are different only behind their beginning are shown from a few words before the difference on. */
function shortOfBoth(before: string, after: string): [string, string] {
  const both: [string, string] = [short(before), short(after)]
  if (both[0] !== both[1] || before === after) return both
  let at = 0
  while (before[at] === after[at]) at++
  const from = before.lastIndexOf(' ', at - WORDS_BEFORE) + 1
  return [`…${short(before.slice(from))}`, `…${short(after.slice(from))}`]
}
const WORDS_BEFORE = 60

function short(text: string): string {
  if (text.length <= LONGEST_VALUE) return text
  // never half of a character that has two parts
  const end = /[\uD800-\uDBFF]/.test(text[LONGEST_VALUE - 1]!) ? LONGEST_VALUE - 1 : LONGEST_VALUE
  return `${text.slice(0, end).trimEnd()}…`
}
