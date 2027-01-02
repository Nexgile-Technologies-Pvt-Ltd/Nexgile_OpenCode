/**
 * One sentence for each event of a run, made by code and never by a model. A sentence says what happened, to what and by whom. The values
 * of the case stand beside it (`facts`), so that a person without the right to them reads the same sentences.
 */
import type { PieceContent } from '@nexgile/agent-runtime/recognition'
import type { ContentFinding, HarmFinding, Json, JsonObject, LeftOut, RunEvent } from '@nexgile/agent-runtime/contracts'
import { onWeb, pageOfDocument } from '../chat/source-place.ts'
import { holdsText, noticedTexts, whyText } from '../files/holds.ts'
import { pieceText } from '../files/piece-text.ts'
import { kindName } from '../files/words.ts'
import { keyNamed, type TextKey } from '../i18n/index.ts'
import { nameOfClass } from '@nexgile/agent-spec/classes'
import { isQuestionId, nameOfQuestion } from '@nexgile/agent-spec/content'
import { titleOfApprovalIn } from '@nexgile/agent-spec/own-questions/titles'
import { howKept } from '../inbox/how-kept.ts'
import { answerInWords, titleOfQuestion } from '../inbox/own-title.ts'
import { dollarsIn } from '../ui/dollars.ts'
import { cityOf } from '../ui/time.ts'
import { languageName } from '../ui/language-name.ts'
import { sizeOf } from '../ui/size.ts'
import { replacedText } from './replaced.ts'
import { someAct, someWork } from './act-words.ts'
import { amountIn, lengthIn } from './lengths.ts'
import { placeName } from './places.ts'
import { goesBack } from './run-index.ts'
import { scoredFacts } from './scored.ts'
import { fitFacts, fitText } from './fitted.ts'
import { sentenceFacts, sentencesText } from './sentenced.ts'
import type { RunEventView, ValueState } from './types.ts'
import { nameIn } from './types.ts'
import { eachOnce } from './used.ts'
import { whyNoAnswer } from './why-no-answer.ts'
import { type Fact, placeOf, shortened, type Words } from './words.ts'

export type Tone = 'plain' | 'good' | 'waiting' | 'bad'

export interface Sentence {
  text: string
  tone: Tone
  facts: Fact[]
}

type EventOf<T extends RunEvent['type']> = Extract<RunEvent, { type: T }>

/** What other events of the same run say about a request. */
export interface Asked {
  action(requestKey: string): EventOf<'action.asked'> | undefined
  /** Whether at first nobody knew if it had happened. */
  wasUnknown(requestKey: string): boolean
  /** The chat programs in which people said yes or no to an approval. */
  channelsOf?(approvalId: string): readonly string[]
  /** The request with which a question was asked. */
  questionOf?(questionId: string): { step: string; title: string } | undefined
  /** Whether another model answers from this call on, or the first one again. */
  isOtherModel(event: RunEvent): boolean
  /** The first event of a run that repeats another one. */
  repeats?: RunEvent | null
  /** What an agent wanted to press on its computer, for the request of an approval. */
  pressOf?(requestKey: string): string | null | undefined
  /** Whether the request is for a package that an agent wants on its workbench. */
  isPackage?(requestKey: string): boolean
  /** The title of a job in the plan of a step. */
  titleOfJob?(planKey: string, job: string): string | undefined
  /** The action that got this receipt. */
  actionOf?(receipt: string): EventOf<'action.asked'> | undefined
  /** What a file of the run is called. */
  nameOfFile?(id: string): string | undefined
}

type Said = ReadonlyArray<Fact | null | Fact[]>

/** So many steps that a run has taken over have their names in its story. The picture and the steps have all of them. */
const MOST_TAKEN = 8

/** What a row of a sum gives is one number, and needs no name of its field. */
const onlyOne = (gives: JsonObject | undefined): Json => (gives === undefined ? null : Object.keys(gives).length === 1 ? Object.values(gives)[0]! : gives)

/** The value of a field that can lie inside another one, such as `customer.region`. */
function valueAt(input: Json | undefined, field: string): string | number | boolean | undefined {
  const found = field.split('.').reduce<Json | undefined>((value, name) => (typeof value === 'object' && value !== null && !Array.isArray(value) ? nameIn(value, name) : undefined), input)
  return typeof found === 'string' || typeof found === 'number' || typeof found === 'boolean' ? found : undefined
}

/** The name of the row that holds when none of the others fits. */
const OTHERWISE = 'otherwise'

/** The model that was asked, and why the ones before it did not answer, for a sentence that goes on after "because". Two with one name say their connections too. */
function insteadOf({ model }: EventOf<'model.called'>, passedOver: Extract<EventOf<'model.called'>, { v: 2 }>['passedOver'], words: Words): { asked: string | null; reasons: string } {
  const all = [...(model ? [model] : []), ...passedOver]
  const nameOf = ({ connection, model: name }: { connection: string; model: string }): string => (all.filter((one) => one.model === name).length > 1 ? `${name} (${connection})` : name)
  const reasons = words.list(passedOver.map(({ reason, since, ...one }) => {
    const values = { model: nameOf(one) }
    if (reason === 'away' && since !== null) return words.t('runs.story.passed.awaySince', { ...values, at: words.times.moment(since) })
    return words.t(keyNamed(`runs.story.passed.${reason}`) ?? 'runs.story.passed.away', values)
  }))
  return { asked: model && nameOf(model), reasons }
}

export function sentenceOf(view: Pick<RunEventView, 'event' | 'actor' | 'at'> & Partial<Pick<RunEventView, 'values'>>, asked: Asked, words: Words): Sentence {
  const { event, actor } = view
  const { fact, facts, sentence } = bound(words)
  const say = (tone: Tone, text: string, ...more: Said): Sentence => ({ text, tone, facts: facts(...more) })
  /** Does not compile when a type of an event, or a way in which one ends, has no sentence. Only a Runtime that was replaced while the page was open sends another one. */
  const newer = (_: never): Sentence => say('plain', sentence('runs.story.newer', { type: event.type }))
  /** The tool that a request was about. An event can come without the request, when only a part of the record is there. */
  const toolOf = (requestKey: string): string => {
    const request = asked.action(requestKey)
    return request ? words.tool(request.tool) : words.t(asked.isPackage?.(requestKey) ? 'runs.aPackage' : asked.pressOf?.(requestKey) === undefined ? 'runs.anAction' : 'runs.aPress')
  }
  const isRead = (requestKey: string): boolean => asked.action(requestKey)?.tool.kind === 'read'
  /** A run can have thirty files, and an event about one of them has only its number. */
  const whichFile = (file: string): Fact | null => fact('runs.fact.file', asked.nameOfFile?.(file) ?? null)

  /**
   * Whether a person looked at the system, because nobody knew how an attempt had ended. Who takes an action back does that in their own name,
   * so there the name alone does not say it.
   */
  const isSeen = (requestKey: string): boolean => actor.kind === 'person' && ((asked.action(requestKey)?.undoes ?? null) === null || asked.wasUnknown(requestKey))

  switch (event.type) {
    case 'run.started': {
      const { kind, id } = event.startedBy
      const workflow = words.workflow(event.workflow)
      const given = [fact('runs.fact.input', event.input), event.v === 1 ? null : fact('runs.fact.headers', event.headers), event.v === 1 ? null : usedPackages(event.uses, words)]
      switch (kind) {
        case 'person': return say('plain', sentence('runs.story.startedByPerson', { who: words.person(id), workflow }), ...given)
        case 'api': return say('plain', sentence('runs.story.startedByApi', { who: words.accessKey(id), workflow }), ...given)
        // a call belongs to no package, so its id says nothing to anybody
        case 'schedule': return say('plain', id.startsWith('call._') ? sentence('runs.story.startedByClock', { workflow }) : sentence('runs.story.startedBySchedule', { who: words.quoted(id), workflow }), ...given)
        case 'event': return say('plain', sentence('runs.story.startedByEvent', { who: id, workflow }), ...given)
        case 'workflow': {
          const { package: of, agent } = event.startedBy
          if (of === undefined) return say('plain', sentence('runs.story.startedByWorkflow', { who: id, workflow }), ...given)
          if (agent !== undefined) return say('plain', sentence('runs.story.askedByPackage', { agent: words.agent(agent, of), workflow }), ...given)
          return say('plain', sentence('runs.story.startedByPackage', { who: words.workflow(id, of), package: words.package(of), workflow }), ...given)
        }
      }
      return newer(kind)
    }
    case 'file.given': {
      const { field, name, mediaType, size, lookedBy } = event
      const values = { kind: kindName(words.t, mediaType), size: sizeOf(words.texts.language, size) }
      if (event.v === 2 && event.link) {
        const { title, path, stays, looksItself } = event.link
        const of = { ...values, place: words.quoted(title), program: lookedBy ?? '' }
        return say('plain', stays ? sentence(looksItself ? 'runs.story.fileStays' : 'runs.story.fileStaysNot', of) : sentence(lookedBy !== null ? 'runs.story.fileLinked' : looksItself ? 'runs.story.fileLinkedItself' : 'runs.story.fileLinkedNot', of), fact('runs.fact.file', name === '' ? null : { [field]: name }), fact('runs.fact.lies', path === '' ? null : path))
      }
      return say('plain', lookedBy === null ? sentence('runs.story.fileNotLooked', values) : sentence('runs.story.fileGiven', { ...values, program: lookedBy }), fact('runs.fact.file', name === '' ? null : { [field]: name }))
    }
    case 'file.came': {
      const { connection, field, name, mediaType, size, lookedBy } = event
      const values = { connection: words.quoted(connection), kind: kindName(words.t, mediaType), size: sizeOf(words.texts.language, size) }
      return say('plain', lookedBy === null ? sentence('runs.story.fileCameNotLooked', values) : sentence('runs.story.fileCame', { ...values, program: lookedBy }), fact('runs.fact.file', name === '' ? null : { [field]: name }))
    }
    case 'file.unlocked': {
      const { name, how, named, step, isPartly } = event
      const text =
        how === 'own' ? sentence('runs.story.fileOpenedOwn', { secret: words.quoted(named ?? '') })
        : how === 'read' ? sentence('runs.story.fileOpenedRead', { step: words.step(step ?? '') })
        : actor.kind === 'person' ? sentence('runs.story.fileOpenedTyped', { who: words.person(actor.id) })
        : sentence('runs.story.fileOpenedSent')
      return say('good', text, fact('runs.fact.file', name || null), fact('runs.fact.stillLocked', isPartly ? words.t('runs.value.stillLocked') : null))
    }
    case 'file.sent': {
      const { connection, name, mediaType, size, until } = event
      const values = { connection: words.quoted(connection), kind: kindName(words.t, mediaType), size: sizeOf(words.texts.language, size) }
      return say('plain', until === undefined ? sentence('runs.story.fileSent', values) : sentence('runs.story.fileSentAsLink', { ...values, until: words.times.moment(until) }), fact('runs.fact.file', name || null))
    }
    case 'file.fetched':
      return say('good', sentence('runs.story.fileFetched', { connection: words.quoted(event.connection) }))
    case 'file.placed': {
      const { connection, name, folder, table, record, address, isNew } = event
      const place = [fact('runs.fact.folder', folder), fact('runs.fact.record', record === null ? null : table === null ? record : `${table} ${record}`)]
      return say('good', sentence(isNew ? 'runs.story.filePlaced' : 'runs.story.filePlacedAgain', { connection: words.quoted(connection) }), fact('runs.fact.file', name || null), ...place, fact('runs.fact.address', address))
    }
    case 'file.taken_away':
      return say('plain', sentence('runs.story.fileTakenAway', { connection: words.quoted(event.connection) }), fact('runs.fact.there', event.there || null))
    case 'database.asked': {
      const { connection, system, person, sql, values, tables, limits, example, partly, part } = event
      const about = [fact('runs.fact.query', sql), fact('runs.fact.values', values.length > 0 ? values : null), fact('runs.fact.tables', tables), fact('runs.fact.partly', partly ?? null), fact('runs.fact.example', example ?? null), fact('runs.fact.sourcePart', part ?? null)]
      return say('plain', sentence(system === 'tables' ? 'runs.story.filesAsked' : 'runs.story.databaseAsked', { connection: words.quoted(connection), who: words.person(person) }), ...about, fact('runs.fact.mostRead', limits.bytes === null ? null : sizeOf(words.texts.language, limits.bytes)))
    }
    case 'database.put_together': {
      const { sources, rows, ms } = event
      const { language } = words.texts
      const number = new Intl.NumberFormat(language)
      // what was asked only to count rows without a partner, or for a match, gave none of the rows
      const gave = sources.filter(({ id }) => !/^[xm]/.test(id)).map(({ id, connection, title, rows: count, times, ms: own }) => (times === 0 ? words.t('runs.value.sourceNotAsked', { part: id, connection, title }) : words.t('runs.value.sourceGave', { part: id, connection, title, count, rows: number.format(count), time: lengthIn(language, own) })))
      const values = { systems: words.list([...new Set(sources.map(({ connection }) => words.quoted(connection)))]), count: rows ?? 0, lines: number.format(rows ?? 0) }
      const why = event.code === null ? null : fact('runs.fact.reason', whyNoAnswer(words, event.code))
      // it was refused before a source was asked: nothing came from any of them
      if (sources.every(({ times }) => times === 0)) return say('bad', sentence('runs.story.noSourceAsked'), why, fact('runs.fact.took', lengthIn(language, ms)))
      return say(rows === null ? 'bad' : 'plain', sentence(rows === null ? 'runs.story.notPutTogether' : 'runs.story.putTogether', values), fact('runs.fact.sourcesGave', gave), why, fact('runs.fact.took', lengthIn(language, ms)))
    }
    case 'other_agent.told': {
      const values = { agent: words.quoted(event.agent), host: event.host, skill: words.quoted(event.skill) }
      return say('waiting', sentence(event.turn === 1 ? 'runs.story.otherAgentTold' : 'runs.story.otherAgentToldMore', values), fact('runs.fact.told', event.text || null), fact('runs.fact.data', event.data), cutFact(event, words))
    }
    case 'other_agent.answered':
      return answeredSentence(event, words)
    case 'file.deleted': {
      const { name, size, because, reason, days, madeFrom } = event
      const values = { size: sizeOf(words.texts.language, size) }
      const text =
        madeFrom !== null ? sentence('runs.story.fileDeletedWith', values)
        : because === 'person' ? sentence('runs.story.fileDeleted', { ...values, who: words.person('id' in actor ? actor.id : '') })
        : sentence('runs.story.fileDeletedByTime', { ...values, count: days ?? 0 })
      return say('plain', text, fact('runs.fact.file', name || null), fact('runs.fact.reason', reason || null))
    }
    case 'results.left':
      return leftSentence(event, words)
    case 'file.made': {
      const { name, mediaType, size, lookedBy, replaces } = event
      const values = { agent: 'id' in actor ? words.agent(actor.id) : '', kind: kindName(words.t, mediaType), size: sizeOf(words.texts.language, size) }
      const text = lookedBy === null ? sentence('runs.story.fileMadeNotLooked', values) : sentence('runs.story.fileMade', { ...values, program: lookedBy })
      return say('good', text, fact('runs.fact.file', name || null), fact('runs.fact.replaces', replaces === null ? null : words.t('runs.value.olderFile')))
    }
    case 'file.written': {
      const { name, mediaType, size, lookedBy, version, isNew, template } = event
      const values = { step: words.step(event.step), kind: kindName(words.t, mediaType), size: sizeOf(words.texts.language, size), version }
      if (event.v === 2 && event.drawn) {
        const { model, words: told } = event.drawn
        const drawn = lookedBy === null ? sentence('runs.story.fileDrawnNotLooked', values) : sentence('runs.story.fileDrawn', { ...values, program: lookedBy })
        return say('good', isNew ? drawn : sentence('runs.story.fileWrittenSame', values), fact('runs.fact.file', name || null), fact('runs.fact.drawnFrom', told || null), fact('runs.fact.drawnWith', model))
      }
      const text = !isNew ? sentence('runs.story.fileWrittenSame', values) : lookedBy === null ? sentence('runs.story.fileWrittenNotLooked', values) : sentence('runs.story.fileWritten', { ...values, program: lookedBy })
      return say('good', text, fact('runs.fact.file', name || null), fact('runs.fact.template', template))
    }
    case 'file.not_written':
      return say('bad', sentence('runs.story.fileNotWritten', { step: words.step(event.step), count: event.misfits }), fact('runs.fact.file', event.name || null))
    case 'sheet.made': {
      const { sheet, version, kind, basedOn, size } = event
      const values = { step: words.step(event.step), kind: words.t(`runs.value.sheet.${kind}`), version, size: sizeOf(words.texts.language, size) }
      return say('good', basedOn === null ? sentence('runs.story.sheetMade', values) : sentence('runs.story.sheetChanged', values), fact('runs.fact.besideChat', String(sheet)), fact('runs.fact.basedOn', basedOn === null ? null : String(basedOn)))
    }
    case 'file.read': {
      const recognised = event.v === 1 ? event : event.recognised
      const about = event.v === 1 ? [whichFile(event.file)] : [whichFile(event.file), fact('runs.fact.holds', holdsText(words, event.holds) || null), fact('runs.fact.noticed', noticedTexts(words, event.noticed).join(', ') || null)]
      if (recognised === null) {
        const why = event.v === 1 ? null : event.why
        return say('plain', why === null ? sentence('runs.story.fileText') : sentence('runs.story.fileNoText', { why: whyText(words, why) }), ...about)
      }
      const { words: count, unsure, unread } = recognised
      const values = { words: count, unsure, unread }
      return say('plain', count === 0 ? sentence(unread === 0 ? 'runs.story.fileEmpty' : 'runs.story.fileUnread') : unread === 0 ? sentence('runs.story.fileRead', values) : sentence('runs.story.fileReadPartly', values), ...about)
    }
    case 'file.rows':
      return say('plain', sentence('runs.story.fileRows', { step: words.step(event.step), count: event.rows }), whichFile(event.file), fact('runs.fact.result', event.result), fact('runs.fact.sheet', event.sheet))
    case 'file.corrected': {
      const { page, was, now } = event
      const noWord = was === '' && now === '' ? null : words.t('runs.value.noWord')
      return say('plain', sentence('runs.story.wordChecked', { who: words.person('id' in actor ? actor.id : ''), page }), whichFile(event.file), fact('runs.fact.wordWas', was || noWord), fact('runs.fact.wordNow', now || noWord))
    }
    case 'file.page_read': {
      const { page, model, pieces: count, unsure, why, costUsd } = event
      const by: Record<string, string | number> = model === null ? { page } : { page, model }
      const about = [whichFile(event.file), fact('runs.fact.notSure', unsure || null), fact('runs.fact.cost', costUsd === '0' ? null : dollarsIn(words.texts.language, costUsd))]
      if (why !== null) {
        const key = keyNamed(`runs.value.pageWhy.${why}`)
        return say('plain', sentence(model === null ? 'runs.story.pageNotRead' : 'runs.story.pageNotReadBy', { ...by, why: key ? words.t(key) : why }), ...about)
      }
      return say('plain', sentence(model === null ? 'runs.story.pageRead' : 'runs.story.pageReadBy', { ...by, count }), ...about)
    }
    case 'file.piece_corrected': {
      const { page, was, now } = event
      const said = (content: JsonObject | null): string => (content === null ? words.t('runs.value.nothingThere') : pieceText(words.texts, content as unknown as PieceContent) || words.t('runs.value.noWord'))
      return say('plain', sentence('runs.story.pieceChecked', { who: words.person('id' in actor ? actor.id : ''), page }), whichFile(event.file), fact('runs.fact.wordWas', said(was)), fact('runs.fact.wordNow', said(now)))
    }
    case 'file.reading_asked': {
      const { level, page, pages } = event
      const who = words.person('id' in actor ? actor.id : '')
      const key = keyNamed(`runs.value.reading.${level ?? ''}`)
      return say(
        'plain', page === null ? sentence('runs.story.readingChosen', { who, level: key ? words.t(key) : (level ?? '') }) : sentence('runs.story.pageAsked', { who, page }),
        whichFile(event.file), fact('runs.fact.pagesNext', page === null ? pages : null),
      )
    }
    case 'file.shown': {
      const { pages, unread, covered } = event
      const values = { step: words.step(event.step), count: pages.length }
      const about = [
        whichFile(event.file),
        fact('runs.fact.pages', pages.join(', ')),
        fact('runs.fact.pagesUnread', unread.join(', ') || null),
        fact('runs.fact.covered', covered || null),
      ]
      return say('plain', sentence('runs.story.fileShown', values), ...about)
    }
    case 'step.started':
      return say('plain', sentence('runs.story.stepStarted', { step: words.step(event.step) }), startedRun(event.step, words))
    case 'step.finished': {
      const step = words.step(event.step)
      // the question to an agent leads to its run already
      const run = placeOf(event.step).callerKey === null ? startedRun(event.step, words) : null
      switch (event.result) {
        case 'done': return say('good', sentence('runs.story.stepDone', { step }), scoredFacts(event.step, event.output, words) ?? fact('runs.fact.output', event.output), run)
        case 'failed': return say('bad', sentence('runs.story.stepFailed', { step, problem: words.problem(event.problem) }), words.problemFacts(event.problem), fact('runs.fact.output', event.output), run)
        case 'skipped': return say('plain', sentence('runs.story.stepSkipped', { step }))
        case 'canceled': return say('plain', sentence(goesBack(event) ? 'runs.story.stepBack' : 'runs.story.stepCanceled', { step }), words.problemFacts(event.problem))
      }
      return newer(event)
    }
    case 'helper.asked':
      return say('plain', sentence('runs.story.helperAsked', { agent: words.agent('id' in actor ? actor.id : ''), helper: words.agent(event.helper) }), fact('runs.fact.input', event.input), event.handsOver.length > 0 ? fact('runs.fact.handsOver', event.handsOver) : null, startedRun(event.step, words))
    case 'plan.made': {
      const { version, enough, why, missing, jobs } = event
      const text = enough ? 'runs.story.planEnough' : version === 1 ? 'runs.story.planMade' : 'runs.story.planChanged'
      const planned = jobs.map(({ title, what, parts }) => ({ name: title, value: shortened([what, ...(parts.length > 0 ? [words.t('runs.value.shares', { count: parts.length })] : [])].join(' ')) }))
      return say('plain', sentence(text, { step: words.step(event.step), version }), fact('runs.fact.reason', why), firstOf(words, 'runs.fact.jobs', planned), fact('runs.fact.missing', missing.join(' · ') || null))
    }
    case 'job.asked':
      return say('plain', sentence('runs.story.jobAsked', { worker: words.step(event.step) }), fact('runs.fact.job', asked.titleOfJob?.(event.plan, event.job) ?? event.job), fact('runs.fact.part', event.part || null))
    case 'job.stopped':
      return say('plain', sentence('runs.story.jobStopped', { who: words.person(event.person), worker: words.step(event.step) }))
    case 'plan.told':
      return say('plain', sentence('runs.story.planTold', { who: words.person(event.person), step: words.step(event.step) }), fact('runs.fact.words', event.words || null))
    case 'plan.ended':
      return say(event.complete ? 'good' : 'plain', sentence(PLAN_ENDS[event.stopped], { step: words.step(event.step) }), fact('runs.fact.missing', event.missing.join(' · ') || null))
    case 'step.retried':
      return say('plain', sentence('runs.story.stepRetried', { who: words.person(event.person), step: words.step(event.step) }), fact('runs.fact.reason', event.reason))
    case 'run.repeated': {
      const values = { who: words.person(event.person), step: words.step(event.from[0] ?? '') }
      const changed = event.changed.length > 0 ? words.list(event.changed.map((name) => words.quoted(name))) : null
      return say('plain', sentence(asked.repeats === event ? 'runs.story.repeats' : 'runs.story.repeated', values), fact('runs.fact.reason', event.reason), fact('runs.fact.changed', changed), fact('runs.fact.input', event.input))
    }
    case 'case.came_again': {
      const { startedBy: { kind, id } } = event
      const changed = event.changed.length > 0 ? words.list(event.changed.map((name) => words.quoted(name))) : null
      if (event.v === 2) return say('plain', sentence('runs.story.cameThanks'), fact('runs.fact.input', event.input))
      if (event.v === 3) return say('plain', sentence('runs.story.cameSameLetter'), fact('runs.fact.input', event.input))
      const text = kind === 'person' ? sentence('runs.story.cameAgainByPerson', { who: words.person(id) }) : kind === 'api' ? sentence('runs.story.cameAgainByApi', { who: words.accessKey(id) }) : sentence('runs.story.cameAgainByEvent')
      return say(event.waits ? 'waiting' : 'plain', text, fact('runs.fact.waitsForLook', event.waits ? words.t('runs.fact.waitsForLook.yes') : null), fact('runs.fact.changed', changed), fact('runs.fact.input', event.input))
    }
    case 'case.looked_at':
      return say('plain', sentence('runs.story.cameLookedAt', { who: words.person(event.person) }))
    case 'run.settled':
      return say('plain', sentence('runs.story.settled', { who: words.person(event.person) }), fact('runs.fact.reason', event.reason))
    case 'run.tried_again': {
      const [step] = event.from
      const values = { number: event.number, step: step === undefined ? '' : words.step(step) }
      const text = asked.repeats === event ? (step === undefined ? 'runs.story.tries' : 'runs.story.tries.from') : step === undefined ? 'runs.story.tried' : 'runs.story.tried.from'
      return say('plain', sentence(text, values), fact('runs.fact.begunBy', actor.kind === 'person' ? words.person(actor.id) : null))
    }
    case 'steps.taken': {
      const names = [...new Set(event.steps.map(({ step }) => words.step(step)))]
      const more = names.length - MOST_TAKEN
      const steps = more > 1 ? words.list([...names.slice(0, MOST_TAKEN), words.t('runs.story.taken.more', { count: more })]) : words.list(names)
      return say('plain', sentence('runs.story.taken', { count: names.length, steps }))
    }
    case 'answers.pinned': {
      const names = [...event.steps.map((step) => words.step(step.split('>').at(-1)!)), ...event.reads.map((id) => words.tool({ kind: 'read', id }))]
      return say('plain', sentence('runs.story.pinned', { count: names.length, answers: words.list(names) }))
    }
    case 'rule.decided': {
      const names = nameIn(words.names.rules, event.rule)
      const isVariant = event.v === 3 && event.variant !== null
      const variant = isVariant ? nameIn(names?.variants?.of ?? {}, event.variant!) : undefined
      const part = event.v !== 3 ? null : isVariant ? words.t('runs.story.ruleVariant', { rule: words.rule(event.rule), variant: words.quoted(variant?.title ?? event.variant!) }) : words.t('runs.story.ruleBasis', { rule: words.rule(event.rule) })
      const rule = part ?? words.rule(event.rule)
      const chosen = event.v === 3 && names?.variants ? valueAt(event.input, names.variants.by.field) : undefined
      const values = [
        ...(chosen === undefined ? [] : [{ label: words.t('runs.fact.variantBy'), values: [{ name: names!.variants!.by.title, value: String(chosen) }] }]),
        ...(variant?.note === undefined ? [] : [{ label: words.t('runs.fact.variantNote'), values: [{ name: '', value: variant.note }] }]),
        fact('runs.fact.input', event.input), fact('runs.fact.output', event.output), words.version(),
      ]
      if (event.by === 'person') return say('plain', sentence('runs.story.rulePerson', { who: words.person(event.person ?? ''), rule }), ...values)
      if (event.v !== 1 && event.rows && event.row === null) {
        const { rows, gives } = event
        const each = gives == null ? null : fact('runs.fact.rowsGave', Object.fromEntries(rows.map((row, at) => [row, onlyOne(gives[at])])))
        const some = [...rows.slice(0, MOST_TAKEN).map(words.quoted, words), ...(rows.length > MOST_TAKEN ? [words.t('runs.story.taken.more', { count: rows.length - MOST_TAKEN })] : [])]
        return say('plain', rows.length === 0 ? sentence('runs.story.ruleNoRow', { rule }) : sentence('runs.story.ruleRows', { rule, count: rows.length, rows: words.list(some) }), each, ...values)
      }
      if (event.row === OTHERWISE) return say('plain', sentence('runs.story.ruleOtherwise', { rule }), ...values)
      if (event.row === null) return say('plain', sentence('runs.story.ruleDecided', { rule }), ...values)
      const note = nameIn(variant?.notes ?? {}, event.row) ?? nameIn(names?.notes ?? {}, event.row)
      const row = words.quoted(event.row)
      const beside = event.v === 1 ? [] : (event.rows ?? []).filter((one) => one !== event.row)
      if (beside.length > 0) values.unshift({ label: words.t('runs.fact.rowsBeside'), values: [{ name: '', value: words.list(beside.map((one) => words.quoted(one))) }] })
      return say('plain', note ? sentence('runs.story.ruleNote', { rule, row, note }) : sentence('runs.story.ruleRow', { rule, row }), ...values)
    }
    case 'kept.found': {
      const { names, found, values } = event
      const said = found.length > 0 ? found : names
      return say('plain', sentence(found.length > 0 ? 'runs.story.keptFound' : 'runs.story.keptEmpty', { names: words.list(said.map((name) => words.quoted(name))) }), fact('runs.fact.kept', values))
    }
    case 'memory.used': {
      const agent = words.agent('id' in actor ? actor.id : '')
      const [entry = ''] = event.entries
      const facts = [fact('runs.fact.input', event.input), fact('runs.fact.output', event.output)]
      if (event.refused !== null) return say('plain', sentence('runs.story.memoryRefused', { agent, why: words.t(`runs.memory.${event.refused}`, { entry }) }), ...facts)
      if (event.does === 'recall') return say('plain', event.entries.length === 0 ? sentence('runs.story.memoryEmpty', { agent }) : sentence('runs.story.memoryRead', { agent, count: event.entries.length }), fact('runs.fact.found', foundInMemory(words, event)), ...facts)
      return say('plain', sentence('runs.story.memoryKept', { agent, entry }), fact('runs.fact.input', event.input))
    }
    case 'memory.proposed': {
      const agent = words.agent('id' in actor ? actor.id : '')
      const { facts, without: why } = event
      if (why !== null) return say('plain', sentence('runs.story.proposedNot', { agent, why: whyNotKept(words, why) }))
      if (facts.length === 0) return say('plain', sentence('runs.story.proposedNothing', { agent }))
      return say(facts.some(({ as }) => as === 'waits') ? 'waiting' : 'plain', sentence('runs.story.proposed', { agent, count: facts.length }), ...facts.map((one, at) => proposedFact(words, one, ((event.output as { facts?: Json[] } | null)?.facts)?.[at] ?? null)))
    }
    case 'sentences.checked':
      return say(event.became === 'asks' ? 'waiting' : event.became === 'stopped' ? 'bad' : 'plain', sentencesText(event, words.agent('id' in actor ? actor.id : ''), words), ...sentenceFacts(event, words))
    case 'fit.checked':
      return say('plain', fitText(event, words.agent('id' in actor ? actor.id : ''), words), ...fitFacts(event, words))
    case 'sources.compared': {
      const texts = { decided: 'runs.story.sourcesDecided', not_known: 'runs.story.sourcesNotKnown', conflict: 'runs.story.sourcesConflict', not_compared: 'runs.story.sourcesNotCompared' } as const
      const text = event.result === 'decided' && event.person !== null ? sentence('runs.story.sourcesByPerson', { who: words.person(event.person) }) : sentence(texts[event.result])
      return say(event.result === 'conflict' ? 'waiting' : event.result === 'not_known' ? 'bad' : 'plain', text, ...sourceFacts(event, words))
    }
    case 'code.asked': {
      const agent = 'id' in actor ? words.agent(actor.id) : ''
      const text = event.writtenBy === 'agent' ? sentence('runs.story.codeAskedByAgent', { agent }) : sentence('runs.story.codeAsked', { step: words.step(event.step) })
      return say('waiting', text, written(fact('runs.fact.program', event.program), event.program), filesFact('runs.fact.files', event.files, words), fact('runs.fact.sites', event.sites.length > 0 ? event.sites : null))
    }
    case 'code.ended': {
      // the own box is where a program runs unless somebody said otherwise: only another place is named
      const at = fact('runs.fact.runsAt', event.way === 'e2b' ? words.t('runs.value.outside', { place: placeName(event.way) }) : null)
      const said = [written(fact('runs.fact.output', event.output), event.output), written(fact('runs.fact.errors', event.errors), event.errors), filesFact('runs.fact.newFiles', event.files, words), at, fact('runs.fact.took', event.times === null ? null : words.t('runs.code.seconds', { seconds: Math.round(event.times.tookMs / 100) / 10 }))]
      switch (event.result) {
        case 'done': return say('good', sentence('runs.story.codeDone'), ...said)
        case 'failed': return say('bad', sentence('runs.story.codeFailed'), ...said)
        case 'broke_off': return say('bad', sentence('runs.story.codeBrokeOff', { why: words.t(`runs.code.limit.${event.limit ?? 'time'}`) }), ...said)
        case 'lost': return say('bad', sentence('runs.story.codeLost'), at)
        case 'refused': return say('bad', sentence('runs.story.codeRefused', { why: words.t(`runs.code.refusal.${event.refusal ?? 'no_box'}`) }))
      }
      return newer(event)
    }
    case 'computer.opened':
      return say('plain', sentence(event.times === 1 ? 'runs.story.computerOpened' : 'runs.story.computerAgain', { step: words.step(event.step) }), fact('runs.fact.sites', event.sites), fact('runs.fact.runsAt', event.place === undefined ? null : words.t('runs.value.outside', { place: placeName(event.place) })))
    case 'computer.acted': {
      const { act, on, end, says, page, why, refused } = event
      const who = 'id' in actor ? (actor.kind === 'agent' ? words.agent(actor.id) : words.person(actor.id)) : ''
      const text = end === 'done' ? 'runs.story.computerDid' : end === 'asks' ? 'runs.story.computerAsks' : end === 'code' ? 'runs.story.computerCode' : 'runs.story.computerNot'
      return say(end === 'done' ? 'plain' : end === 'asks' || end === 'code' ? 'waiting' : 'bad', sentence(text, { who, what: someAct(act, words) }),
        // what was pressed or filled in may say something of the case: beside the sentence
        fact('runs.fact.actedOn', act === 'key' ? event.with : on), fact('runs.fact.reason', why), fact('runs.fact.said', says), fact('runs.fact.filledIn', act === 'fill' || act === 'choose' ? event.with : null), fact('runs.fact.page', page && [page.title, page.address].filter((one) => one !== '').join(' · ')),
        fact('runs.fact.refusedSites', refused.length > 0 ? refused : null), fact('runs.fact.file', event.file))
    }
    case 'computer.taken':
      return say('plain', sentence(COMPUTER_TAKEN[event.for], { who: words.person(event.person), step: words.step(event.step) }))
    case 'computer.given_back':
      return say('plain', sentence(COMPUTER_BACK[event.because], { who: words.person(event.person), step: words.step(event.step) }))
    case 'computer.ended':
      return say('plain', sentence('runs.story.computerEnded', { step: words.step(event.step), count: event.acts }))
    case 'workbench.opened':
      return say('plain', sentence(event.times === 1 ? 'runs.story.workbenchOpened' : 'runs.story.workbenchAgain', { step: words.step(event.step) }), fact('runs.fact.sites', event.sites.length > 0 ? event.sites : null),
        fact('runs.fact.packages', event.packages.length > 0 ? event.packages.map(({ from, host, only }) => `${from} (${host})${only === null ? '' : `: ${only.join(', ')}`}`) : null))
    case 'workbench.did': {
      const { act, on, with: text, folder, end, code, says, output, reached, refused, files } = event
      // the Runtime itself fetches the repositories
      const who = 'id' in actor ? (actor.kind === 'agent' ? words.agent(actor.id) : words.person(actor.id)) : words.t('runs.story.runtime')
      const isCommand = act === 'run' || act === 'start'
      return say(WORK_TONES[end], sentence(act === 'ask_for_package' && end === 'done' ? 'runs.story.workbenchMay' : WORK_ENDS[end], { who, what: someWork(act, words), step: words.step(event.step) }),
        // the command and its output may say something of the case: beside the sentence
        written(fact(isCommand ? 'runs.fact.command' : 'runs.fact.actedOn', on), isCommand ? on : null), fact('runs.fact.folder', isCommand ? folder : null), fact('runs.fact.endCode', code === 0 ? null : code), fact('runs.fact.noticed', says),
        written(fact(act === 'ask_for_package' ? 'runs.fact.reason' : 'runs.fact.text', text), act === 'ask_for_package' ? null : text), written(fact('runs.fact.printed', output || null), output),
        fact('runs.fact.reached', reached.length > 0 ? reached : null), fact('runs.fact.refused', refused.length > 0 ? refused.map(({ what, why }) => `${what}: ${why}`) : null),
        fact('runs.fact.files', files.length > 0 ? files.map((file) => asked.nameOfFile?.(file) ?? file) : null))
    }
    case 'workbench.loaded':
      return say('plain', sentence('runs.story.workbenchLoaded', { step: words.step(event.step), count: event.packages.length }), fact('runs.fact.packages', event.packages.map(({ from, name, version }) => `${name} ${version} (${from})`)))
    case 'workbench.taken':
      return say('plain', sentence('runs.story.workbenchTaken', { who: words.person(event.person), step: words.step(event.step) }))
    case 'workbench.given_back':
      return say('plain', sentence(WORKBENCH_BACK[event.because], { who: words.person(event.person), step: words.step(event.step) }))
    case 'workbench.ended':
      return say('plain', sentence('runs.story.workbenchEnded', { step: words.step(event.step), count: event.acts }), fact('runs.fact.keptUntil', event.keptUntil === null ? null : words.times.moment(event.keptUntil)))
    case 'workbench.folder_deleted':
      return say('plain', sentence('runs.story.workbenchDeleted', { step: words.step(event.step) }))
    case 'answer.scored': {
      const { number, round, most, judges } = event
      const score = words.number(event.score)
      const values = { step: words.step(event.step), number, score }
      return say('plain', most === null ? sentence('runs.story.answerScoredPlain', values) : sentence('runs.story.answerScored', { ...values, most: words.number(most) }),
        fact('runs.fact.answer', event.answer), fact('runs.fact.whyScore', event.reason || null), judgesFact(judges, words), fact('runs.fact.round', round))
    }
    case 'knowledge.kept':
      return keptSentence(event, words)
    case 'protect.used':
      return protectSentence(event, words, event.file === null ? null : whichFile(event.file))
    case 'code.kept':
      return say('plain', sentence('runs.story.codeKept', { agent: 'id' in actor ? words.agent(actor.id) : '' }))
    case 'model.called': {
      const model = event.model ? event.model.model : words.t('runs.story.modelRole', { role: words.quoted(event.role) })
      if (event.failure === 'canceled') return say('plain', sentence('runs.story.modelCut', { model }))
      const { passedOver = [] } = 'passedOver' in event ? event : {}
      if (passedOver.length > 0) {
        const { asked: other, reasons } = insteadOf(event, passedOver, words)
        if (event.failure === null) return say('plain', sentence('runs.story.modelInstead', { model: other ?? model, reasons }))
        return say('bad', other !== null ? sentence('runs.story.modelInsteadFailed', { model: other, code: event.failure, reasons }) : sentence('runs.story.modelNobody', { role: words.quoted(event.role), reasons }))
      }
      if ('level' in event && event.level !== undefined && event.failure === null) return say('plain', sentence(`runs.story.modelLevel.${event.level}`, { model }))
      if (event.failure === null) return say('plain', sentence(asked.isOtherModel(event) ? 'runs.story.modelBack' : 'runs.story.modelAnswered', { model }))
      return say('bad', sentence('runs.story.modelFailed', { model, code: event.failure }))
    }
    case 'lists.sent': {
      const { of: count, tokens, asJson } = event
      const [read, json] = [words.number(String(tokens)), words.number(String(asJson))]
      return say('plain', sentence(tokens < asJson ? 'runs.story.listsSentShort' : 'runs.story.listsSent', { count, agent: words.agent('id' in actor ? actor.id : ''), tokens: read, json }))
    }
    case 'lists.read':
      return say('plain', sentence(event.isRead ? 'runs.story.listsRead' : 'runs.story.listsNotRead', { agent: words.agent('id' in actor ? actor.id : '') }))
    case 'model.thought':
      return say('plain', sentence('runs.story.modelThought'), fact('runs.fact.thought', event.text === null && view.values === 'shown' ? words.t('runs.story.modelThoughtHeld') : event.text), event.isCut ? fact('runs.fact.thoughtCut', words.t('runs.story.modelThoughtCut')) : null)
    case 'model.level': {
      if (event.by === 'again') return say('plain', sentence('runs.story.level.again'))
      const key = keyNamed(`runs.story.levelWhy.${event.why}`)
      const values = { agent: 'id' in actor ? words.agent(actor.id) : '', why: key ? words.t(key) : event.why }
      if (event.by === 'moved') return say('plain', sentence('runs.story.level.moved', values))
      return say('plain', event.level === 'normal' ? sentence('runs.story.level.normal', values) : sentence(`runs.story.level.${event.level}`, { ...values, sure: words.percent(event.sure ?? '1') }))
    }
    case 'action.asked': {
      const tool = words.tool(event.tool)
      const agent = event.agentId === null ? null : words.agent(event.agentId)
      const read = event.tool.kind === 'read'
      const text = agent
        ? sentence(read ? 'runs.story.readAskedByAgent' : 'runs.story.actionAskedByAgent', { agent, tool })
        : sentence(read ? 'runs.story.readAsked' : 'runs.story.actionAsked', { tool })
      return say('waiting', text, askedFacts(event, words))
    }
    case 'action.done': {
      const request = asked.action(event.requestKey)
      const tool = toolOf(event.requestKey)
      const { receipt } = event
      const more = [...(request ? askedFacts(request, words) : []), fact('runs.fact.output', event.output), ...('documents' in event ? documentFacts(event.documents, words) : []), 'used' in event && event.used ? usedFact(event.used, words) : null, 'leaves' in event && event.leaves ? leavesFact(event.leaves, words) : null, fact('runs.fact.notes', event.v !== 1 && event.notes.length > 0 ? event.notes : null), fact('runs.fact.seen', event.saw), fact('runs.fact.approvedBy', event.allowedBy.length > 0 ? event.allowedBy : null)]
      if (isRead(event.requestKey)) return say('plain', sentence('runs.story.readDone', { tool }), ...more, request && maySeeValues(view.values) ? searchFact(request.tool.id, receipt, words) : null)
      if (actor.kind === 'person' && isSeen(event.requestKey)) return say('good', sentence('runs.story.actionDoneSeen', { who: words.person(actor.id), tool, receipt }), ...more)
      if (request && request.undoes !== null) {
        const first = asked.actionOf?.(request.undoes)
        // a run can have done the same more than once, so the receipt stays beside the name
        const undone = first ? `${words.tool(first.tool)} (${request.undoes})` : words.quoted(request.undoes)
        return say('good', actor.kind === 'person' ? sentence('runs.story.undoneBy', { who: words.person(actor.id), tool, undone, receipt }) : sentence('runs.story.undone', { tool, undone, receipt }), ...more)
      }
      if ('otherwise' in event) return say(event.otherwise.some(({ isForPerson }) => isForPerson) ? 'bad' : 'plain', sentence('runs.story.actionDoneOtherwise', { tool, receipt }), named(words, 'runs.fact.otherwise', event.otherwise.map((one) => ({ name: one.field, value: howKept(words.texts, one) }))), ...more)
      return say('good', sentence('before' in event && event.before ? 'runs.story.actionDoneBefore' : 'runs.story.actionDone', { tool, receipt }), ...more)
    }
    case 'action.refused':
    case 'action.failed':
    case 'action.unknown': {
      const request = asked.action(event.requestKey)
      const values = { tool: toolOf(event.requestKey), problem: words.problem(event.problem) }
      const more = [...(request ? askedFacts(request, words) : []), ...words.problemFacts(event.problem)]
      const read = isRead(event.requestKey)
      // it was only asked something back. Who answers, and what, comes next in the run, and how an agent has to answer is nothing for people
      if (read && event.type === 'action.refused' && event.problem.code === 'asks_back') {
        const message = event.problem.message.split(' To answer it, call ')[0]!
        return say('waiting', sentence('runs.story.readAsksBack', values), ...(request ? askedFacts(request, words) : []), ...words.problemFacts({ ...event.problem, message }))
      }
      if (event.type === 'action.refused') return say('bad', sentence(read ? 'runs.story.readRefused' : 'runs.story.actionRefused', values), ...more)
      if (event.type === 'action.unknown') return say('bad', sentence(read ? 'runs.story.readUnknown' : 'runs.story.actionUnknown', values), ...more)
      // a colleague has it open over there. The system changed nothing, and the run tries it again by itself
      if (event.problem.code === 'in_use') return say('waiting', sentence(read ? 'runs.story.readInUse' : 'runs.story.actionInUse', values), ...more)
      // the system has answered, and what the run waits for is not over there: nothing has failed, and it asks again
      if (read && event.problem.code === 'still_at_work') return say('waiting', sentence('runs.story.readStillAtWork', values), ...more)
      if (!read && actor.kind === 'person' && isSeen(event.requestKey)) return say('bad', sentence('runs.story.actionFailedSeen', { who: words.person(actor.id), tool: values.tool }), ...more, fact('runs.fact.seen', event.saw))
      return say('bad', sentence(read ? 'runs.story.readFailed' : 'runs.story.actionFailed', values), ...more, fact('runs.fact.seen', event.saw))
    }
    case 'action.let_out':
      return say('plain', sentence('runs.story.actionLetOut', { who: words.person(event.person), tool: toolOf(event.requestKey) }), fact('runs.fact.reason', event.reason))
    case 'action.put_off': {
      const why = words.t(`runs.story.actionPutOff.${event.because}`, { place: cityOf(event.clock) })
      return say('waiting', sentence('runs.story.actionPutOff', { tool: toolOf(event.requestKey), until: words.times.moment(event.until), why }), event.clocks.length > 1 ? fact('runs.fact.clocks', event.clocks.map(cityOf).join(', ')) : null)
    }
    case 'action.looked_for':
      return say('plain', sentence('runs.story.actionLookedFor', { who: words.person(event.person), tool: toolOf(event.requestKey) }), fact('runs.fact.lookedAt', event.where), fact('runs.fact.seen', event.words))
    case 'action.came_back':
      return say(event.isLate ? 'waiting' : 'bad', sentence(event.isLate ? 'runs.story.cameBack.late' : 'runs.story.cameBack', { tool: toolOf(event.requestKey), why: words.t(`runs.story.cameBack.why.${event.why}`) }), fact('runs.fact.cameBackTo', Array.isArray(event.who) ? event.who.join(', ') : event.who), fact('runs.fact.cameBackSaid', event.said))
    case 'approval.asked': {
      const values = { tool: toolOf(event.requestKey), rule: words.rule(event.askedBy), role: words.role(event.role), deadline: words.times.moment(event.deadline) }
      const text = (event.v === 3 || event.v === 4) && event.peopleNeeded > 1 ? sentence('runs.story.approvalAskedOfMany', { ...values, number: String(event.peopleNeeded) }) : sentence('runs.story.approvalAsked', values)
      return say('waiting', text, fact('runs.fact.request', titleOfApprovalIn(words.texts.language, event.title)), fact('runs.fact.outsideNeeded', event.v === 4 ? event.outsideNeeded : null), words.version())
    }
    case 'approval.said': {
      const values = { who: words.person(event.person), tool: toolOf(event.requestKey) }
      const more = [fact('runs.fact.reason', event.reason), fact('runs.fact.channel', event.v === 1 ? null : words.channels([event.channel])), fact('runs.fact.saw', event.saw), words.version()]
      const at = event.v === 3 && event.goesAt !== null ? words.times.moment(event.goesAt) : null
      if (event.answer === 'no') return say('bad', sentence('runs.story.saidNo', values), ...more)
      if (event.moreNeeded > 0) return say('plain', sentence('runs.story.saidYesFirst', { ...values, count: event.moreNeeded }), fact('runs.fact.goesAt', at), ...more)
      return at !== null ? say('good', sentence('runs.story.saidYesLater', { ...values, at }), ...more) : say('good', sentence('runs.story.saidYes', values), ...more)
    }
    case 'approval.taken_back':
      return say('plain', sentence(event.said === 'yes' ? 'runs.story.tookYesBack' : 'runs.story.tookNoBack', { who: words.person(event.person), tool: toolOf(event.requestKey) }), fact('runs.fact.channel', words.channels([event.channel])))
    case 'approval.decided': {
      const tool = toolOf(event.requestKey)
      const people = words.list(event.people.map(words.person))
      // `reason` is the one of the last decision; the reason of each person is in `decisions`
      const said = event.decisions.length > 0 ? words.decisionFacts(event.decisions) : facts(fact('runs.fact.reason', event.reason))
      const rest = facts(fact('runs.fact.channel', words.channels(asked.channelsOf?.(event.approvalId) ?? [])), fact('runs.fact.saw', event.saw), words.version())
      switch (event.result) {
        case 'given': return say('good', sentence('runs.story.approvalGiven', { people, tool }), said, rest)
        case 'refused': return say('bad', sentence('runs.story.approvalRefused', { people, tool }), said, rest)
        case 'over': return say('bad', sentence('runs.story.approvalOver', { tool }), said, rest)
        case 'withdrawn': return say('plain', sentence('runs.story.approvalWithdrawn', { tool }), said, rest)
      }
      return newer(event)
    }
    case 'question.asked': {
      // without any time for the first ones, the others were asked at the same moment: the owners of two pages that disagree
      const isForAll = Date.parse(event.deadline) - Date.parse(view.at) < 1000
      return say('waiting', sentence(isForAll ? 'runs.story.questionAskedAll' : 'runs.story.questionAsked', { role: words.role(event.role), deadline: words.times.moment(event.deadline) }), fact('runs.fact.question', titleOfQuestion(words.texts, event.title)))
    }
    case 'question.answered':
      switch (event.result) {
        case 'answered': return say('good', sentence('runs.story.questionAnswered', { who: words.person(event.person ?? '') }), fact('runs.fact.answer', answerInWords(words.texts, asked.questionOf?.(event.questionId), event.answer) as Json), fact('runs.fact.channel', event.v === 2 ? words.channels([event.channel]) : null))
        case 'over': return say('bad', sentence('runs.story.questionOver'))
        case 'withdrawn': return say('plain', sentence('runs.story.questionWithdrawn'))
      }
      return newer(event)
    case 'outside.asked': {
      const who = words.person(`outside:${event.outsideId}`)
      const about = [fact('runs.fact.address', event.address), fact('runs.fact.group', event.v === 1 ? null : event.group)]
      if (event.refused !== null) return say('bad', sentence('runs.story.outsideRefused', { who }), fact('runs.fact.reason', words.t(`outside.why.${event.refused}`)), ...about)
      const until = words.times.moment(event.until)
      if (event.by !== null && event.link === 1) return say('waiting', sentence('runs.story.outsideAdded', { by: words.person(event.by), who, until }), ...about)
      return event.by === null ? say('waiting', sentence('runs.story.outsideAsked', { who, until }), ...about) : say('waiting', sentence('runs.story.outsideRenewed', { by: words.person(event.by), who, until }), ...about)
    }
    case 'outside.sent':
      return say('plain', sentence(event.unsure ? 'runs.story.outsideUnsure' : `runs.story.outsideSent.${event.kind}`, { who: words.person(`outside:${event.outsideId}`) }), fact('runs.fact.address', event.address), fact('runs.fact.subject', event.subject), fact('runs.fact.text', event.text))
    case 'outside.opened':
      return say('plain', sentence('runs.story.outsideOpened', { who: words.person(`outside:${event.outsideId}`) }))
    case 'outside.answered':
      if (event.v === 2) {
        const question = event.about === 'question' ? asked.questionOf?.(event.askedId) : undefined
        return say(event.said === 'yes' ? 'good' : 'bad', sentence(`runs.story.outsideSaid.${event.said}`, { who: words.person(`outside:${event.outsideId}`) }), fact('runs.fact.answer', event.answer === null ? null : (answerInWords(words.texts, question, event.answer) as Json)), fact('runs.fact.reason', event.reason), fact('runs.fact.saw', event.saw))
      }
      return say('good', sentence('runs.story.outsideAnswered', { who: words.person(`outside:${event.outsideId}`) }), fact('runs.fact.address', event.address), fact('runs.fact.saw', event.saw))
    case 'outside.ended': {
      const who = words.person(`outside:${event.outsideId}`)
      if (event.result === 'taken_back' && event.by !== null) return say('plain', sentence('runs.story.outsideTakenBack', { by: words.person(event.by), who }))
      return say(event.result === 'closed' || event.result === 'not_delivered' || event.result === 'not_allowed' ? 'bad' : 'plain', sentence(`runs.story.outsideEnded.${event.result}`, { who }))
    }
    case 'content.checked':
      return contentSentence(event, words)
    case 'conversation.heard':
      return heardSentence(event, words)
    case 'case.given_out':
      return say('plain', sentence('runs.story.caseGivenOut', { asked: words.person(event.askedBy), agreed: words.person(event.agreedBy) }), fact('runs.fact.madeUp', replacedText(event.replaced, words) || null), fact('runs.fact.testFile', event.file), fact('runs.fact.testNote', event.note ?? null))
    case 'case.kept_back':
      // nobody took it back: the case has got a class since
      if (actor.kind === 'system') return say('waiting', sentence(event.mayHaveLeft ? 'runs.story.caseKeptBackClassLate' : 'runs.story.caseKeptBackClass'))
      return say('plain', sentence(event.mayHaveLeft ? 'runs.story.caseKeptBackLate' : 'runs.story.caseKeptBack', { who: words.person('id' in actor ? actor.id : '') }))
    case 'case.classed':
      return say('waiting', sentence(`runs.story.caseClassed.${event.because}`, { class: nameOfClass(event.class), who: words.person(event.source ?? '') }), fact('runs.fact.classBefore', event.before && nameOfClass(event.before)))
    case 'case.class_asked': {
      const values = { who: words.person(event.person), before: nameOfClass(event.before), class: event.class === null ? '' : nameOfClass(event.class) }
      const about = event.file === null ? 'case' : 'file'
      return say('waiting', sentence(event.class === null ? `runs.story.${about}ClassAskedNone` : `runs.story.${about}ClassAsked`, values), fact('runs.fact.reason', event.reason))
    }
    case 'case.class_decided': {
      const values = { who: words.person(event.person ?? ''), before: nameOfClass(event.before), class: event.class === null ? '' : nameOfClass(event.class) }
      const isNone = event.decision === 'approved' && event.class === null
      return say(event.decision === 'rejected' ? 'bad' : 'plain', sentence(`runs.story.${event.file === null ? 'case' : 'file'}ClassDecided.${isNone ? 'approvedNone' : event.decision}`, values), fact('runs.fact.reason', event.note))
    }
    case 'text.translated': {
      const said = event.texts.flatMap(({ pieces }) => pieces.flatMap(({ text, said }) => (said === null ? [] : [{ name: shortened(text), value: shortened(said) }])))
      const other = event.texts.flatMap(({ differs: { missing, added } }) => [...missing, ...added])
      const values = { who: words.person(event.person), language: languageName(words.texts.language, event.language), model: event.model ?? '' }
      return say('plain', sentence(`runs.story.translated.${event.approvalId === null ? 'question' : 'approval'}`, values), named(words, 'runs.fact.translated', said), fact('runs.fact.notSame', other.join(' · ') || null))
    }
    case 'run.stopped': {
      const values = { who: words.person(event.person), until: event.v === 1 ? '' : words.times.moment(event.until) }
      const paused = event.v === 1 ? 'runs.story.runPaused' : event.planned ? 'runs.story.runPausedAsPlanned' : 'runs.story.runPausedUntil'
      return say(event.form === 'pause' ? 'waiting' : 'bad', sentence(event.form === 'pause' ? paused : 'runs.story.runEnded', values), fact('runs.fact.reason', event.reason))
    }
    case 'run.continued':
      // its time was over, or the agent goes on without what is paused
      if (event.person === 'system') return say('plain', sentence('runs.story.runContinuedByItself'))
      return say('plain', sentence('runs.story.runContinued', { who: words.person(event.person) }), fact('runs.fact.reason', event.reason))
    case 'run.finished': {
      const output = fact('runs.fact.output', event.output)
      const problem = words.problemFacts(event.problem)
      switch (event.result) {
        case 'done': return say('good', sentence('runs.story.runDone'), output)
        case 'failed': return say('bad', sentence('runs.story.runFailed', { problem: words.problem(event.problem) }), problem, output)
        case 'canceled': return say('bad', sentence('runs.story.runCanceled'), problem, output)
        case 'overdue': return say('bad', sentence('runs.story.runOverdue'), problem, output)
      }
      return newer(event)
    }
    // the program went back to an older version, or both run side by side, or its bytes are lost: only that it happened can be said
    case 'newer': return say('plain', sentence(view.values === 'lost' ? 'runs.story.lost' : 'runs.story.newer', { type: event.wrote.type }))
    default:
      return newer(event)
  }
}

const filesFact = (label: TextKey, files: ReadonlyArray<{ name: string }>, words: Words): Fact | null => words.fact(label, files.length === 0 ? null : files.map(({ name }) => name))

/** A fact whose text is shown line by line, as somebody wrote it. */
const written = (fact: Fact | null, text: string | null): Fact | null => (fact && text ? { ...fact, written: text } : fact)

const bound = (words: Words) => ({ fact: words.fact.bind(words), facts: words.facts.bind(words), sentence: words.sentence.bind(words) })

/** What each judge said, on its own scale: "4 of 5: The letter names no date." With one judge the reason of the answer says it already. */
const judgesFact = (judges: Extract<RunEvent, { type: 'answer.scored' }>['judges'], words: Words): Fact | null =>
  judges.length < 2 ? null : named(words, 'runs.fact.judges', judges.map(({ judge, result, most, reason }) => ({ name: judge, value: words.t('runs.value.judged', { result: words.number(String(result)), most: words.number(String(most)), reason }) })))

const COMPUTER_TAKEN: Record<EventOf<'computer.taken'>['for'], TextKey> = { own: 'runs.story.computerTaken', sign_in: 'runs.story.computerTaken.signIn', code: 'runs.story.computerTaken.code' }
const WORKBENCH_BACK: Record<EventOf<'workbench.given_back'>['because'], TextKey> = { person: 'runs.story.workbenchBack', quiet: 'runs.story.workbenchBack.quiet', over: 'runs.story.workbenchBack.over' }
const WORK_ENDS: Record<EventOf<'workbench.did'>['end'], TextKey> = {
  done: 'runs.story.workbenchDid', failed: 'runs.story.workbenchFailed', runs: 'runs.story.workbenchRuns', stopped: 'runs.story.workbenchStopped', refused: 'runs.story.workbenchRefused', gone: 'runs.story.workbenchGone', asks: 'runs.story.workbenchAsks',
}
/** A command that fails is a part of the work: the agent reads why, and goes on. */
const WORK_TONES: Record<EventOf<'workbench.did'>['end'], Tone> = { done: 'plain', failed: 'plain', runs: 'plain', stopped: 'plain', refused: 'bad', gone: 'bad', asks: 'waiting' }
const COMPUTER_BACK: Record<EventOf<'computer.given_back'>['because'], TextKey> = { person: 'runs.story.computerBack', quiet: 'runs.story.computerBack.quiet', over: 'runs.story.computerBack.over' }

/** Why nobody works on a plan any more. */
const PLAN_ENDS: Record<EventOf<'plan.ended'>['stopped'], TextKey> = {
  enough: 'runs.story.planEnded.enough', rounds: 'runs.story.planEnded.rounds', budget: 'runs.story.planEnded.budget', time: 'runs.story.planEnded.time', planner: 'runs.story.planEnded.planner',
}

/** More jobs of a plan nobody reads in a story. The page of the plan has all of them. */
const FIRST_JOBS = 8
const firstOf = (words: Words, label: TextKey, all: Fact['values']): Fact | null => {
  const some = named(words, label, all.slice(0, FIRST_JOBS))
  return some && (all.length > FIRST_JOBS ? { ...some, more: words.t('runs.scored.more', { count: all.length - FIRST_JOBS }) } : some)
}

/** Titles with what belongs to each: facts whose values have names. */
const named = (words: Words, label: TextKey, values: Array<{ name: string; value: string }>): Fact | null => (values.length === 0 ? null : { label: words.t(label), values })

/** With links to the documents of knowledge bases as they were then, and to the others where they stand: a page of the web has nothing else. */
const withPages = (fact: Fact | null, documents: ReadonlyArray<{ title: string; address: string | null }>): Fact | null => {
  const pages: NonNullable<Fact['pages']> = []
  const outside = new Map<string, { name: string; url: URL }>()
  for (const { title, address } of documents) {
    const [page, url] = [pageOfDocument(address), onWeb(address ?? '')]
    if (page !== null) pages.push({ name: title, to: page })
    else if (url) outside.set(url.href, { name: title, url })
  }
  return fact && { ...fact, ...(pages.length > 0 && { pages }), ...(outside.size > 0 && { outside: [...outside.values()] }) }
}

/** Whoever may not see what a search has answered hears nothing of its question either. */
const maySeeValues = (values: ValueState = 'shown'): boolean => values === 'shown' || values === 'too_large'
/** The way to what a search in a knowledge base has found, for whoever may look there. */
function searchFact(read: string, receipt: string, words: Words): Fact | null {
  const page = nameIn(words.names.searches ?? {}, read)
  return page ? { label: words.t('runs.fact.search'), values: [], pages: [{ name: words.t('runs.fact.search.open'), to: page(receipt), is: 'search' }] } : null
}

const dayIn = (at: string, words: Words): string => words.times.day(`${at.slice(0, 10)}T12:00:00Z`)
/** Whose a source is, which version was read, and how old it is: "Owner: Legal · version 3.0 · changed on 2 January 2027 · approved until 31 December 2027". `on`: the day for which somebody has searched. */
function sourceLine({ owner, version, changedAt, until, holds = [], on }: { owner: string | null; version: string; changedAt: string | null; until: string | null; holds?: ReadonlyArray<{ from: string | null; until: string | null }>; on?: string | undefined }, words: Words): string {
  const day = (at: string) => dayIn(at, words)
  return [
    owner === null ? words.t('runs.source.notApproved') : words.t('runs.source.owner', { owner: words.role(owner) }),
    version === 'unknown' ? '' : words.t('runs.source.version', { version }),
    changedAt === null ? '' : words.t('runs.source.changed', { day: day(changedAt) }),
    until === null ? '' : words.t('runs.source.until', { day: day(until) }),
    ...holds.map((one) => words.t(`runs.source.holds.${one.from === null ? 'until' : one.until === null ? 'from' : 'between'}`, { from: one.from === null ? '' : day(one.from), until: one.until === null ? '' : day(one.until) })),
    on === undefined ? '' : words.t('runs.source.on', { day: day(on) }),
  ].filter((part) => part !== '').join(' · ')
}
const notUsedFact = (notUsed: ReadonlyArray<{ title: string; why: LeftOut; on?: string | undefined }>, words: Words): Fact | null =>
  named(words, 'runs.fact.notUsed', notUsed.map(({ title, why, on }) => ({ name: title, value: why === 'not_now' && on !== undefined ? words.t('runs.leftOut.notOn', { day: dayIn(on, words) }) : words.t(`runs.leftOut.${why}`) })))

/** What a step has encrypted, opened, signed or checked, and with which keys. Neither the text nor the key is there. */
function protectSentence({ step, does, way, keys, signers = [], count, file, valid, why }: EventOf<'protect.used'>, words: Words, name: Fact | null): Sentence {
  const [key, isWrong] = does === 'check' ? [valid === false ? ('wrong' as const) : ('check' as const), valid === false] : [does, false]
  const text = file === null ? words.sentence(`runs.story.protect.${key}`, { step: words.step(step), count: count ?? 1 }) : words.sentence(`runs.story.protect.${key}.file`, { step: words.step(step) })
  return {
    text, tone: isWrong ? 'bad' : 'good',
    facts: words.facts(name, words.fact('runs.fact.why', why === null ? null : words.t(`runs.protect.why.${why as WhyNoSignature}`)), words.fact('runs.fact.way', way), words.fact('runs.fact.keys', orNone(keys)), words.fact('runs.fact.signers', orNone(signers))),
  }
}
/** Without one there is no line: "Signed by: nothing" would say more than anybody knows. */
const orNone = (keys: string[]): string[] | null => (keys.length === 0 ? null : keys)
type WhyNoSignature = 'no_signature' | 'unknown_key' | 'changed' | 'key_ended' | 'key_taken_back' | 'ended' | 'weak'

/** The documents behind the answer to a read, with owner and date, and those of which nothing is in it. */
/** Documents that a step has given to a knowledge base, or taken out of it. A run that handed one in says so: the base may still have to read it, and its owner to look at it. */
function keptSentence({ step, base, what, count, change, documents, isTry }: EventOf<'knowledge.kept'>, words: Words): Sentence {
  const values = { step: words.step(step), base: words.quoted(base), count }
  const key = isTry ? 'runs.story.knowledgeTry' : what === 'put' ? (change === null ? 'runs.story.knowledgeSame' : 'runs.story.knowledgePut') : change === null ? 'runs.story.knowledgeNotThere' : 'runs.story.knowledgeRemoved'
  const names = documents.map(({ key: id, title, wasThere }) => (what === 'put' && wasThere && change !== null ? words.t('runs.story.nextVersion', { title: title ?? id }) : (title ?? id)))
  const more = names.length - MOST_TAKEN
  const fact = named(words, 'runs.fact.documents', (more > 1 ? names.slice(0, MOST_TAKEN) : names).map((value) => ({ name: '', value })))
  return { text: words.sentence(key, values), tone: change === null ? 'plain' : 'good', facts: fact ? [{ ...fact, ...(more > 1 && { more: words.t('runs.story.taken.more', { count: more }) }) }] : [] }
}

/** On which days the whole document holds. What a sentence of it says of some days stands in its text. */
const daysOfAll = (holds: Extract<EventOf<'action.done'>, { v: 7 | 8 }>['documents'][number]['holds']) => holds?.spans.filter(({ by }) => by !== 'words') ?? []

function documentFacts(documents: Extract<EventOf<'action.done'>, { v: 7 | 8 }>['documents'], words: Words): Array<Fact | null> {
  return [
    withPages(named(words, 'runs.fact.documents', documents.filter(({ why }) => why === null).map(({ title, version, changedAt, approval, holds, on }) => ({ name: title, value: sourceLine({ owner: approval?.owner ?? null, version, changedAt, until: approval?.until ?? null, holds: daysOfAll(holds), on }, words) }))), documents.filter(({ why }) => why === null)),
    notUsedFact(documents.flatMap(({ title, why, on }) => (why === null ? [] : [{ title, why, on }])), words),
  ]
}

/** What a read took over at a system where each question costs money: what the system said before, what it has read, and how long it took. */
function usedFact(used: NonNullable<Extract<EventOf<'action.done'>, { v: 5 | 6 | 7 | 8 }>['used']>, words: Words): Fact | null {
  const { statedBytes, readBytes, ms } = used
  const documents = 'documents' in used ? used.documents : undefined
  const bytes = (of: number | null) => (of === null ? words.t('runs.used.notSaid') : sizeOf(words.texts.language, of))
  return named(words, 'runs.fact.used', [
    { name: words.t('runs.used.stated'), value: bytes(statedBytes) },
    // a database of documents says how many it looks at, and of what it has read it says nothing
    ...(documents === undefined ? [{ name: words.t('runs.used.read'), value: bytes(readBytes) }] : [{ name: words.t('runs.used.documents'), value: new Intl.NumberFormat(words.texts.language).format(documents) }]),
    { name: words.t('runs.used.time'), value: words.t('runs.code.seconds', { seconds: new Intl.NumberFormat(words.texts.language, ms < 1000 ? { maximumSignificantDigits: 1 } : { maximumFractionDigits: 1 }).format(ms / 1000) }) },
  ])
}

/** How long the answer of a system stays, whose terms do not allow to keep it, with the way to these terms. */
function leavesFact({ system, docs, hours }: NonNullable<Extract<EventOf<'action.done'>, { v: 6 | 7 | 8 }>['leaves']>, words: Words): Fact {
  const url = onWeb(docs)
  const value = hours === 0 ? words.t('runs.leaves.run') : hours % 24 === 0 && hours > 48 ? words.t('runs.leaves.days', { count: hours / 24 }) : words.t('runs.leaves.hours', { count: hours })
  return { label: words.t('runs.fact.leaves'), values: [{ name: '', value }], ...(url && { outside: [{ name: words.t('runs.leaves.terms', { system }), url }] }) }
}
/** What left the record after the run, and what stays of it, such as the numbers of places. */
function leftSentence({ systems, answers, events, steps, files, stays }: EventOf<'results.left'>, words: Words): Sentence {
  const terms = systems.flatMap(({ name, docs }) => {
    const url = onWeb(docs)
    return url ? [{ name: words.t('runs.leaves.terms', { system: name }), url }] : []
  })
  const kept = stays.flatMap(({ values }) => values)
  const numbers = [
    ...(answers > 0 ? [{ name: words.t('runs.left.answers'), value: words.number(String(answers)) }] : []),
    ...(events.length > 0 ? [{ name: words.t('runs.left.events'), value: words.number(String(events.length)) }] : []),
    ...(steps.length > 0 ? [{ name: words.t('runs.left.steps'), value: words.list(steps.map((step) => words.step(step))) }] : []),
    ...(files.length > 0 ? [{ name: words.t('runs.left.files'), value: words.number(String(files.length)) }] : []),
  ]
  const facts = words.facts(named(words, 'runs.fact.left', numbers), kept.length > 0 ? words.fact('runs.fact.stays', kept) : null)
  const [first, ...others] = facts
  return { text: words.sentence('runs.story.resultsLeft', { systems: words.list(systems.map(({ name }) => name)) }), tone: 'plain', facts: first ? [{ ...first, ...(terms.length > 0 && { outside: terms }) }, ...others] : [] }
}

/** What was decided and by which sources, what another one says, and what was found and not used. */
function sourceFacts({ fields, sources, notUsed }: EventOf<'sources.compared'>, words: Words): Array<Fact | null> {
  const titleOf = (key: string) => words.quoted(sources.find((one) => one.key === key)?.title ?? key)
  const valueOf = (value: Json) => words.fact('runs.fact.decided', value)?.values.map((one) => one.value).join(', ') ?? words.t('runs.none')
  return [
    named(words, 'runs.fact.decided', fields.filter(({ said }) => said.some(({ stands }) => stands === 'holds')).map(({ field, value }) => ({ name: field, value: valueOf(value) }))),
    named(words, 'runs.fact.otherSources', fields.flatMap(({ field, said }) => said.filter(({ stands }) => stands !== 'holds').map(({ source, value, stands }) => ({ name: field, value: words.t(`runs.source.${stands as 'wider' | 'other_is_right' | 'open'}`, { source: titleOf(source), value: valueOf(value) }) })))),
    withPages(named(words, 'runs.fact.sources', sources.map((source) => ({ name: source.title, value: sourceLine(source, words) }))), sources),
    notUsedFact(notUsed, words),
  ]
}

const askedFacts = (event: EventOf<'action.asked'>, words: Words): Fact[] =>
  words.facts(words.fact('runs.fact.input', event.input), event.forPerson === null ? null : words.fact('runs.fact.forPerson', words.person(event.forPerson)))

const cutFact = ({ isCut }: { isCut?: true }, words: Words): Fact | null => (isCut ? words.fact('runs.fact.rest', words.t('runs.fact.onlyBeginning')) : null)

/** The words of the protocol for how a task stands. Another one is said as it came. */
const TASK_STATES: Readonly<Record<string, readonly [TextKey, Tone]>> = {
  completed: ['runs.story.otherAgentAnswered', 'plain'],
  input_required: ['runs.story.otherAgentAsks', 'waiting'],
  auth_required: ['runs.story.otherAgentSignIn', 'bad'],
  submitted: ['runs.story.otherAgentAtWork', 'waiting'],
  working: ['runs.story.otherAgentAtWork', 'waiting'],
  canceled: ['runs.story.otherAgentCanceled', 'bad'],
  failed: ['runs.story.otherAgentFailed', 'bad'],
  rejected: ['runs.story.otherAgentRejected', 'bad'],
}

/** What an agent of another platform said. Its own words stand beside the sentence, and never in it. */
function answeredSentence(event: EventOf<'other_agent.answered'>, words: Words): Sentence {
  const { sentence } = bound(words)
  const { state, marks, text, data, files } = event
  const [said, tone] = Object.hasOwn(TASK_STATES, state) ? TASK_STATES[state]! : (['runs.story.otherAgentState', 'plain'] as const)
  return {
    text: [
      sentence(said, { agent: words.quoted(event.agent), state: words.quoted(state) }),
      ...(marks.includes('wants_secret') ? [sentence('runs.story.otherAgentWantsSecret')] : []),
      ...(marks.includes('speaks_of_approval') ? [sentence('runs.story.otherAgentSpeaksOfApproval')] : []),
    ].join(' '),
    tone: marks.length > 0 ? 'bad' : tone,
    facts: words.facts(words.fact('runs.fact.said', text || null), words.fact('runs.fact.data', data.length > 1 ? data : (data[0] ?? null)), filesFact('runs.fact.files', files.map((name) => ({ name })), words), cutFact(event, words)),
  }
}

/** What an agent has read in the place of the older messages of a long conversation. */
function heardSentence({ from, summary, leftOut, noSummary }: EventOf<'conversation.heard'>, words: Words): Sentence {
  const { sentence } = bound(words)
  const parts = [sentence('runs.story.heardFrom', { from })]
  if (summary) {
    const which = summary.number === null ? 'runs.story.heardOwnSummary' : summary.isNew ? 'runs.story.heardNewSummary' : 'runs.story.heardSummary'
    parts.push(sentence(which, { upTo: summary.upTo, number: summary.number ?? 0 }))
    if (summary.isCorrected) parts.push(sentence('runs.story.heardCorrected'))
  }
  if (leftOut) {
    const { from: first, to: last } = leftOut
    parts.push(noSummary === null ? sentence('runs.story.heardLeftOut', { first, last }) : sentence('runs.story.heardNoSummary', { first, last, code: noSummary }))
  }
  return { text: parts.join(' '), tone: noSummary === null ? 'plain' : 'bad', facts: words.facts(summary?.digest ? words.fact('runs.fact.summaryDigest', summary.digest) : null) }
}

/** What the check of the content found: by kind and number, never a value. One event can say several things. */
function contentSentence(event: EventOf<'content.checked'>, words: Words): Sentence {
  const { sentence } = bound(words)
  const counted = (found: readonly ContentFinding[]): string => words.list(found.map(({ kind, by, count }) => (kind === 'own' ? words.t('runs.content.kind.own', { count, name: by ?? '' }) : words.t(`runs.content.kind.${kind}`, { count }))))
  const by = (rule: ContentFinding['rule']): ContentFinding[] => event.found.filter((finding) => finding.rule === rule)
  const harms = event.harms ?? []
  const named = (found: readonly HarmFinding[]): string[] => found.map(({ harm, level }) => words.t('runs.content.harm', { harm: words.t(`runs.content.harm.${harm}`), level: words.t(`runs.content.harm.level.${level}`) }))
  const isHeld = ({ rule }: HarmFinding): boolean => (event.verdict === 'refuse' && rule === 'refuse') || (event.verdict === 'ask' && rule === 'ask')
  const held = named(harms.filter(isHeld))
  const went = named(harms.filter((one) => !isHeld(one)))
  const parts: string[] = []
  const judged = (event.checks ?? []).filter((one) => one.judged)
  const checks = (event.checks ?? []).filter((one) => !one.judged)
  const checksThat = (says: (typeof checks)[number]['says'], isAway: boolean): string => words.list(checks.filter((one) => one.says === says && (one.isAway ?? false) === isAway).map(({ check }) => words.quoted(words.checkName(check))))
  // a check of the company only notes a kind of personal data, and the rule of the area then hides it. Or it is another check that stops the text
  const isWhole = event.verdict === 'pass' && event.found.every(({ rule }) => rule === 'note')
  // what holds the text back comes first
  for (const [says, text] of [['refuse', 'runs.story.checkRefused'], ['ask', 'runs.story.checkAsks'], ['note', isWhole ? 'runs.story.checkNoted' : 'runs.story.checkFound']] as const) {
    const [answered, away] = [checksThat(says, false), checksThat(says, true)]
    if (answered) parts.push(sentence(text, { what: answered }))
    if (away) parts.push(sentence('runs.story.checkAway', { what: away }))
  }
  // a sentence that is against a rule in words: which rule, how bad it is, and what followed
  for (const [says, text] of [['refuse', 'runs.story.ruleRefused'], ['ask', 'runs.story.ruleAsks'], ['warn', 'runs.story.ruleWarned'], ['note', 'runs.story.ruleNoted']] as const) {
    const rules = judged.filter((one) => one.says === says)
    if (rules.length > 0) parts.push(sentence(text, { what: words.list([...new Set(rules.map((one) => ruleOf(one, words)))]) }))
  }
  if (held.length > 0) parts.push(sentence(event.verdict === 'refuse' ? 'runs.story.contentRefuse' : 'runs.story.contentAsk', { what: words.list(held) }))
  if (event.verdict === 'refuse' && by('refuse').length > 0) parts.push(sentence('runs.story.contentRefuse', { what: counted(by('refuse')) }))
  if (by('ask').length > 0) parts.push(sentence('runs.story.contentAsk', { what: counted(by('ask')) }))
  if (by('hide').length > 0) parts.push(sentence('runs.story.contentHid', { what: counted(by('hide')) }))
  // what stands on none of the pages of a file that goes to somebody outside. What was only noted is said too where something else stops it
  const beside = (rule: string): string[] => ('beside' in event ? event.beside : []).filter((one) => one.rule === rule).map(({ what, count }) => words.t(`runs.content.beside.${what}`, { count }))
  for (const [rule, text] of [['refuse', 'runs.story.contentBesideRefuse'], ['approval', 'runs.story.contentBesideAsk'], ['note', 'runs.story.contentBesideNote']] as const) {
    if (beside(rule).length > 0) parts.push(sentence(text, { what: words.list(beside(rule)) }))
  }
  const [noted, warned] = [by('note').filter((one) => one.follows !== 'warn'), by('note').filter((one) => one.follows === 'warn')]
  if (noted.length > 0) parts.push(sentence('runs.story.contentNoted', { what: counted(noted) }))
  if (warned.length > 0) parts.push(sentence('runs.story.contentWarned', { what: counted(warned) }))
  if (went.length > 0) parts.push(sentence(event.verdict === 'pass' ? 'runs.story.contentHarmNoted' : 'runs.story.contentHarmAlso', { what: words.list(went) }))
  const orders = event.marks.filter(({ kind }) => kind !== 'topic')
  const topics = event.marks.filter(({ kind }) => kind === 'topic')
  if (orders.length > 0) parts.push(sentence('runs.story.contentMarks', { what: words.list([...new Set(orders.map(({ kind }) => words.t(`runs.content.mark.${kind}`)))]) }))
  if (topics.length > 0) parts.push(sentence('runs.story.contentTopics', { what: words.list(topics.map(({ by: name }) => words.t('runs.content.mark.topic', { name: name ?? '' }))) }))
  // that a server of the company did not answer is said already
  const gaps = event.gaps.filter(({ by: name }) => !checks.some(({ check, isAway }) => isAway && check === name))
  if (gaps.length > 0) parts.push(sentence('runs.story.contentGaps', { what: words.list([...new Set(gaps.map(({ kind }) => words.t(`runs.content.gap.${kind}`)))]) }))
  if (event.verdict === 'refuse' && by('refuse').length === 0 && held.length === 0 && beside('refuse').length === 0 && !checksThat('refuse', false) && !judged.some((one) => one.says === 'refuse')) parts.push(sentence('runs.story.contentStopped'))
  if (event.raisesApproval) parts.push(sentence('runs.story.contentRaises'))
  // a model has judged a text, and nothing in it is against a rule: the record says that somebody looked
  if (parts.length === 0) parts.push(sentence('runs.story.ruleNothing', { count: event.judging?.asked ?? 0 }))
  return { text: parts.join(' '), tone: event.verdict === 'pass' ? 'plain' : event.verdict === 'ask' ? 'waiting' : 'bad', facts: words.facts(words.fact('runs.fact.details', words.t(`runs.content.place.${event.place}`)), words.companyFact(checks), judgedFact(judged, words), judgingFact(event.judging, words)) }
}

type CheckOfRule = NonNullable<EventOf<'content.checked'>['checks']>[number]
/** `“Promises a return” (high)` */
const ruleOf = ({ check, judged }: CheckOfRule, words: Words): string =>
  words.t('runs.content.rule', { rule: judged?.question && isQuestionId(judged.question) ? nameOfQuestion(judged.question, words.texts.language) : check, severity: words.t(`severity.${judged?.severity ?? 'high'}`) })
/** Each sentence that is against a rule, and why a model says so. None stands there for somebody who may not read it, or after it was deleted. */
function judgedFact(all: readonly CheckOfRule[], words: Words): Fact | null {
  const judged = all.filter((one) => one.judged!.sentence !== '')
  if (judged.length === 0) return null
  return { label: words.t('runs.fact.againstRules'), values: judged.map((one) => ({ name: ruleOf(one, words), value: `${words.quoted(one.judged!.sentence)}${one.reason === null ? '' : ` ${one.reason}`}` })) }
}
/** What the model that judges has cost, and how long it took: also when it found nothing. */
function judgingFact(judging: EventOf<'content.checked'>['judging'], words: Words): Fact | null {
  if (!judging || (judging.calls === 0 && judging.without === null)) return null
  const { asked, tookMs, costUsd, without } = judging
  return words.fact('runs.fact.judging', [words.t('runs.content.judging', { count: asked, time: lengthIn(words.texts.language, tookMs), amount: amountIn(words.texts.language, costUsd) }), ...(without === null ? [] : [words.t('runs.content.judging.without')])].join(' '))
}

/** How an agent found what it remembers. Null: it asked without words, or in an area without the search by meaning. */
function foundInMemory({ t }: Words, { found, only_words: why }: EventOf<'memory.used'>): string | null {
  if (!found) return null
  const count = found.words + found.both
  if (why === undefined) return t('runs.memory.found', { meaning: found.meaning + found.both, words: count })
  return t('runs.memory.onlyWords', { words: count, why: t(`runs.memory.why.${why === 'no_model' || why === 'not_ready' || why === 'stopped' || why === 'kept' || why === 'only_codes' || why === 'service_away' ? why : 'away'}`) })
}

const PROPOSED_AS = { waits: 'runs.proposed.waits', kept: 'runs.proposed.kept', known: 'runs.proposed.known', waited: 'runs.proposed.waited', try: 'runs.proposed.try' } as const satisfies Record<Exclude<EventOf<'memory.proposed'>['facts'][number]['as'], 'left_out'>, TextKey>

const LIMITS_OF_A_STEP = ['budget_over', 'budget_reached', 'too_many_tokens', 'too_many_calls', 'too_slow', 'overdue']
/** Failures of the model and of its connection have words of their own at the call of the model, right before this event. */
function whyNotKept({ t }: Words, code: string): string {
  const known = keyNamed(`runs.memory.${code}`)
  return t(known ?? (LIMITS_OF_A_STEP.includes(code) ? 'runs.memory.limit' : code.startsWith('content') ? 'runs.memory.kept_back' : 'runs.memory.away'), { code })
}

/** What became of a fact that a model has found, with the fact and the sentence that says it. */
function proposedFact(words: Words, { as, entry = '', against, why = '' }: EventOf<'memory.proposed'>['facts'][number], said: Json): Fact | null {
  if (as === 'left_out') return words.fact('runs.proposed.leftOut', said, { why: whyNotKept(words, why) })
  return against === undefined ? words.fact(PROPOSED_AS[as], said, { entry }) : words.fact('runs.proposed.against', said, { entry: against })
}

/** The way to the run that a step or an agent has started in another package. */
export function startedRun(step: string, words: Words): Fact | null {
  const to = nameIn(words.names.started ?? {}, step)
  return to === undefined ? null : { label: words.t('runs.fact.started'), values: [], pages: [{ name: words.t('runs.fact.started.open'), to, is: 'run' }] }
}

/** Which releases of other packages the run has chosen when it began. */
function usedPackages(uses: Extract<RunEvent, { type: 'run.started'; v: 2 }>['uses'], words: Words): Fact | null {
  if (uses === undefined || uses.length === 0) return null
  return {
    label: words.t('runs.fact.uses'),
    values: eachOnce(uses).map((one) => ({ name: nameIn(words.names.others ?? {}, one.package)?.title ?? one.package, value: one.version ?? words.t('runs.fact.uses.none', { range: one.range }) })),
  }
}
