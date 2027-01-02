/**
 * The class of a case in the Runtime, such as PROTECTED (GRD-3, docs/agents/classes-of-information.md): what says it, and what follows from it. Everybody who hands a
 * text of a case on asks here: before a model reads it (`whyNoModel`), before it goes to a system (`whyNoSystem`), and before somebody makes something of it that stays
 * when the case is over (`staysInCase`). Who sees it is held by the database (`../store/viewer.ts`).
 *
 * An area without a rule for classes has none, and nothing here asks the database for it.
 */
import {
  classInDocument, classOfValue, classSaid, type ClassRules, hiddenFrom, highestClass, highestNamed, type InformationClass, isRestricted, needsOf, rankOfClass, restrictedClasses, unmarkedClass, whyNoModel, whyNoSystem,
} from '@nexgile/agent-spec/classes'
import type { Clock, OfTexts } from '../contracts/index.ts'
import type { Json } from '../contracts/json.ts'
import { keyedDigests } from '../ledger/keyed-digest.ts'
import type { RuntimeKeys } from '../record/index.ts'
import {
  type AreaTx, classesOfCases, classesOfDocuments, classesOfFiles, classesOfRuns, classesOfShelves, classOfRun, type ClassPrint, type ClassSaid, type ClassSource, documentsBehindCase, documentsToClass, documentsWithNames, findClassPrint, holdDocumentClass, getPersonInArea, hiding, listTalkers, putClassPrints, raiseClass, readDocumentParts, setDocumentClass, sha256, takeMemoryBack,
  type Store,
} from '../store/index.ts'
import { printsOf, textsIn } from './prints.ts'
import { OF_NO_CASE, whoseTexts, withTextsOf } from './whose.ts'

export interface ClassDeskOptions {
  store: Pick<Store, 'inArea'>
  clock: Pick<Clock, 'now'>
  /** The rules that hold in the area. Empty: none, or the area does not have the part that holds them. */
  rulesOf(areaId: string): readonly ClassRules[]
  /** For the digests by which a part of a text is known again. */
  keys: RuntimeKeys
  /** The connections of the models that can answer for this role, with those that step in for it. Empty: nobody has set it up. Left out: nobody knows them, and what a model may read is only asked before it is called. */
  modelsFor?(areaId: string, role: string, runId: string | null): Promise<ReadonlyArray<{ name: string; labels: readonly string[] }>>
}

export class ClassDesk {
  private readonly digests: ReturnType<typeof keyedDigests>

  constructor(private readonly options: ClassDeskOptions) {
    this.digests = keyedDigests(options.keys, 'parts of texts with a class')
  }

  /** Whether anything is asked of a class here. */
  isOn(areaId: string): boolean {
    return this.options.rulesOf(areaId).length > 0
  }

  rulesOf(areaId: string): readonly ClassRules[] {
    return this.options.rulesOf(areaId)
  }

  /** The highest class of these texts. Null: they have none, or the area has no rules for classes. Who does not say whose they are means those of the work at hand (`whose.ts`). */
  async classOf(areaId: string, { ofClass, ...said }: OfTexts): Promise<InformationClass | null> {
    const rules = this.options.rulesOf(areaId)
    if (rules.length === 0) return null
    const of: OfTexts = said.runId === undefined && said.textsOf === undefined ? whoseTexts() : said
    return highestClass([await this.classOfCases(areaId, of, rules), ofClass, of.ofClass])
  }
  private async classOfCases(areaId: string, { runId, textsOf }: OfTexts, rules: readonly ClassRules[]): Promise<InformationClass | null> {
    if (runId !== undefined) {
      const found = await this.options.store.inArea(areaId, (tx) => classOfRun(tx, runId), 'classes.run')
      // nobody knows this run here, so nobody can say that its texts are harmless
      return found === null ? highestNamed(rules) : (found.class ?? unmarkedClass(rules))
    }
    if (textsOf === undefined) return highestNamed(rules)
    if (textsOf.length === 0) return null
    const found = await this.options.store.inArea(areaId, (tx) => classesOfCases(tx, textsOf), 'classes.cases')
    return highestClass(textsOf.map((id) => found.get(id) ?? unmarkedClass(rules)))
  }

  /** Why a model of this connection may not read these texts, in one sentence. Null: it may. */
  async whyNoModel(areaId: string, of: OfTexts, connection: { name: string; labels?: readonly string[] }): Promise<string | null> {
    const rules = this.options.rulesOf(areaId)
    return rules.length === 0 ? null : whyNoModel(rules, await this.classOf(areaId, of), { name: connection.name, labels: connection.labels ?? [] })
  }

  /** Why these texts may not go to this system: a connection, a check, a channel or a service by its name in the settings. Null: they may. */
  async whyNoSystem(areaId: string, of: OfTexts, system: string): Promise<string | null> {
    const rules = this.options.rulesOf(areaId)
    return rules.length === 0 ? null : whyNoSystem(rules, await this.classOf(areaId, of), system)
  }

  /** Why a store outside, in which a knowledge base keeps what it has here too, gets nothing: a document of the base has a class that may not go there, or the question has. */
  async whyNotWithBase(areaId: string, of: OfTexts, base: string, connection: string): Promise<string | null> {
    if (!this.isOn(areaId)) return null
    const ofBase = await this.options.store.inArea(areaId, (tx) => classesOfShelves(tx, 'base', base), 'classes.base')
    return this.whyNoSystem(areaId, { ...of, ...(ofBase.length > 0 && { ofClass: highestClass([of.ofClass, ...ofBase])! }) }, connection)
  }

  /** The same for a case, inside of the transaction that is about to hand something of it on. */
  async whyNotIn(tx: AreaTx, caseId: string, system: string): Promise<string | null> {
    const rules = this.options.rulesOf(tx.area)
    return rules.length === 0 ? null : whyNoSystem(rules, (await classesOfCases(tx, [caseId])).get(caseId) ?? unmarkedClass(rules), system)
  }

  /** Whether what this case says has to stay in it: nobody makes a memory, knowledge, an example or a judgement of it, because those have no class and go to others. */
  async staysInCase(areaId: string, of: OfTexts): Promise<boolean> {
    const rules = this.options.rulesOf(areaId)
    return rules.length > 0 && isRestricted(needsOf(rules, await this.classOf(areaId, of)))
  }

  /** Of these runs those whose case has a class from which something follows: what they have left elsewhere, such as in a memory, is for no other case. */
  async closedRuns(tx: AreaTx, runIds: ReadonlyArray<string | null>): Promise<ReadonlySet<string>> {
    const rules = this.options.rulesOf(tx.area)
    if (rules.length === 0) return new Set()
    const found = await classesOfRuns(tx, [...new Set(runIds.filter((one) => one !== null))])
    return new Set([...found].flatMap(([id, to]) => (isRestricted(needsOf(rules, to ?? unmarkedClass(rules))) ? [id] : [])))
  }

  /** The classes that somebody with these roles may not see in the area. `null`: cases without a class, which count as `unmarked` of the rules. */
  hiddenFrom(areaId: string, roles: ReadonlySet<string>): Array<InformationClass | null> {
    const rules = this.options.rulesOf(areaId)
    return rules.length === 0 ? [] : withUnmarked(rules, hiddenFrom(rules, roles))
  }

  /**
   * What the work at hand does not find when it searches or reads: what none of the models of its agent may read, and in a conversation what the person may not see to whom it answers.
   * Found and then refused, it would only end the work. `null`: texts without a class, which count as `unmarked` of the rules.
   */
  async notForWork(areaId: string): Promise<Array<InformationClass | null>> {
    if (!this.isOn(areaId)) return []
    const { runId, reader } = whoseTexts()
    const roles = runId === undefined ? null : await this.options.store.inArea(areaId, async (tx) => {
      const person = (await listTalkers(tx, [runId])).get(runId)
      return person === undefined ? null : new Set((await getPersonInArea(tx, person))?.roles)
    }, 'classes.talker')
    return this.notFor(areaId, { roles, reader, runId })
  }
  private async notFor(areaId: string, { roles, reader, runId }: { roles: ReadonlySet<string> | null; reader?: string | undefined; runId?: string | undefined }): Promise<Array<InformationClass | null>> {
    const rules = this.options.rulesOf(areaId)
    const models = reader === undefined ? [] : ((await this.options.modelsFor?.(areaId, reader, runId ?? null)) ?? [])
    const unread = models.length === 0 ? [] : restrictedClasses(rules).filter((one) => models.every((model) => whyNoModel(rules, one, model) !== null))
    return withUnmarked(rules, [...new Set([...unread, ...(roles === null ? [] : hiddenFrom(rules, roles))])])
  }
  /** Searches or reads for the work at hand, which does not find what is not for it: `hidden`, for whoever does not ask the database. */
  async forWork<T>(areaId: string, work: (hidden: ReadonlyArray<InformationClass | null>) => Promise<T>): Promise<T> {
    const hidden = await this.notForWork(areaId)
    return hiding(areaId, hidden, () => work(hidden))
  }

  /** A question of a person about several cases, which a model of the role `reader` answers: without the cases that the person may not see, and without those that no model of this role may read. */
  async forPerson<T>(areaId: string, { person, reader, asked }: { person: string; reader: string; /** What stands in the question itself. */ asked: Json }, work: () => Promise<T>): Promise<T> {
    if (!this.isOn(areaId)) return withTextsOf(OF_NO_CASE, work)
    const roles = new Set((await this.options.store.inArea(areaId, (tx) => getPersonInArea(tx, person), 'classes.person'))?.roles)
    const hidden = await this.notFor(areaId, { roles, reader })
    const of = await this.ofText(areaId, asked)
    return hiding(areaId, hidden, () => withTextsOf(of, work))
  }

  /**
   * For work that makes something of cases that stays when they are over and goes to others: a judgement, a number, a test, a proposal, whatever Studio hears. It finds no case with a class
   * from which something follows, also when a person has asked for exactly that one.
   */
  openOnly<T>(areaIds: readonly string[], work: () => T): T {
    const [first, ...others] = areaIds
    if (first === undefined) return withTextsOf(OF_NO_CASE, work)
    const rules = this.options.rulesOf(first)
    return hiding(first, withUnmarked(rules, restrictedClasses(rules)), () => this.openOnly(others, work))
  }

  /** Whose a text is that belongs to no case, because somebody tries it or asks about several: what stands in it can still have a class. */
  async ofText(areaId: string, value: Json): Promise<OfTexts> {
    const rules = this.options.rulesOf(areaId)
    if (rules.length === 0) return OF_NO_CASE
    const part = await this.partIn(areaId, value)
    const ofClass = highestClass([classOfValue(value, rules), part?.class])
    return { ...OF_NO_CASE, ...(ofClass && { ofClass }) }
  }
  private async partIn(areaId: string, value: Json): Promise<{ class: InformationClass } | null> {
    const prints = this.digestsOf(printsOf(textsIn(value)))
    return prints.length === 0 ? null : this.options.store.inArea(areaId, (tx) => findClassPrint(tx, digestsIn(prints)), 'classes.part')
  }

  /** The work at hand has got something of these documents, so its case has their class before anybody hands it on. Without a run nothing happens: a person looks at them. */
  async tookDocuments(areaId: string, ids: readonly string[]): Promise<void> {
    const { runId } = whoseTexts()
    if (runId === undefined || ids.length === 0 || !this.isOn(areaId)) return
    await this.lookAtDocuments(areaId, { ids })
    await this.tookClasses(areaId, await this.options.store.inArea(areaId, (tx) => classesOfDocuments(tx, ids), 'classes.taken'))
  }
  /** The same for documents of a knowledge base, by their names in a version of it. */
  async tookFromBase(areaId: string, { shelf, version, names }: { shelf: string; version: number; names: readonly string[] }): Promise<void> {
    if (names.length === 0 || whoseTexts().runId === undefined || !this.isOn(areaId)) return
    await this.tookDocuments(areaId, await this.options.store.inArea(areaId, (tx) => documentsWithNames(tx, shelf, version, names), 'classes.named'))
  }
  /** The same where the classes are known. `of`: which text said it. */
  async tookClasses(areaId: string, classes: ReadonlyArray<InformationClass | null>, of?: string): Promise<void> {
    const { runId } = whoseTexts()
    const highest = highestClass(classes)
    if (runId === undefined || highest === null || !this.isOn(areaId)) return
    await this.options.store.inArea(areaId, async (tx) => {
      const run = await classOfRun(tx, runId)
      if (run) await this.raiseIn(tx, run.caseId, { class: highest, source: 'document', mark: `documents ${of ?? highest}`, ...(of !== undefined && { sourceId: of }), runId })
    }, 'classes.took')
  }

  /** The classes of these cases, for whoever deals with many of them that are alike. Empty: nothing is asked of a class here. */
  async classesIn(tx: AreaTx, caseIds: readonly string[]): Promise<ReadonlyMap<string, InformationClass | null>> {
    return this.isOn(tx.area) ? classesOfCases(tx, caseIds) : new Map()
  }

  /** Who may see one of these cases, by the roles that somebody has in the area: nobody else is asked, or hears that something waits. */
  async whoSees(tx: AreaTx, caseIds: readonly string[]): Promise<(caseId: string, roles: readonly string[]) => boolean> {
    if (!this.isOn(tx.area)) return () => true
    const found = await classesOfCases(tx, caseIds)
    return (caseId, roles) => !this.hiddenFrom(tx.area, new Set(roles)).includes(found.get(caseId) ?? null)
  }

  /** Whether something of this case may stand in a system outside where people read it. `roles`: of whoever reads it there. Null: others read there too, and nobody knows who. */
  async mayStandIn(tx: AreaTx, caseId: string, system: string, roles: readonly string[] | null): Promise<boolean> {
    return !this.isOn(tx.area) || ((await this.whyNotIn(tx, caseId, system)) === null && (await this.whoSees(tx, [caseId]))(caseId, roles ?? []))
  }

  /** Something in the case has said this class. It goes up, never down, and so do the cases of the runs that belong to it. `mark`: the same one counts once. */
  async raise(areaId: string, caseId: string, one: { class: InformationClass; source: ClassSource; mark: string; sourceId?: string | undefined; runId?: string | undefined }): Promise<void> {
    if (!this.isOn(areaId)) return
    await this.options.store.inArea(areaId, (tx) => this.raiseIn(tx, caseId, one), 'classes.raise')
  }
  async raiseIn(tx: AreaTx, caseId: string, { class: to, source, mark, sourceId, runId }: Parameters<ClassDesk['raise']>[2]): Promise<void> {
    await raiseClass(tx, caseId, { mark, class: to, rank: rankOfClass(to), source, sourceId, runId }, this.options.clock.now())
  }

  /** What the workflow says of the class of a case (`case.class`), or whoever starts it, before anybody reads the case. `said` undefined: nothing. */
  async stateIn(tx: AreaTx, { caseId, runId }: { caseId: string; runId: string }, said: Json | undefined, source: 'workflow' | 'person', sourceId?: string): Promise<void> {
    const to = said === undefined ? null : classSaid(said, this.options.rulesOf(tx.area))
    if (to !== null && this.isOn(tx.area)) await this.raiseIn(tx, caseId, { class: to, source, mark: `${source} ${runId}`, sourceId, runId })
  }

  /** The class of a file that somebody has given with an answer. Files of the case itself say theirs by themselves (migration 0257). */
  async raiseByFile(tx: AreaTx, runId: string, { id, digest }: { id: string; digest: string }, said: ClassSaid): Promise<void> {
    const { caseId } = (await classOfRun(tx, runId))!
    await putClassPrints(tx, id, said, said.prints)
    await this.raiseIn(tx, caseId, { class: said.class, source: said.from === 'not_read' ? 'not_read' : 'file', mark: `file ${digest}`, sourceId: id, runId })
  }

  /** Looks at a value on its way into the case for a marking, and for a part of a text that has a class. The case has the class before anybody reads the value. */
  async look(areaId: string, { caseId, runId }: { caseId: string; runId?: string | undefined }, value: Json, rules = this.options.rulesOf(areaId)): Promise<InformationClass | null> {
    const found = classOfValue(value, rules)
    const prints = this.digestsOf(printsOf(textsIn(value)))
    if (found === null && prints.length === 0) return null
    return this.options.store.inArea(areaId, async (tx) => {
      const part = await findClassPrint(tx, digestsIn(prints))
      if (part) await this.raiseIn(tx, caseId, { class: part.class, source: 'document', mark: `part ${part.sourceId}`, sourceId: part.sourceId, runId })
      // what is said here is a digest of the whole value: when two people have said that it does not count, the same value does not count again
      if (found) await this.raiseIn(tx, caseId, { class: found, source: 'text', mark: `text ${sha256(JSON.stringify(value))}`, runId })
      return highestClass([found, part?.class])
    }, 'classes.look')
  }

  /**
   * The class of a file before anybody works with it. `texts`: what stands in it. Null: nobody can read it, and then it counts as the highest class that a rule names,
   * until a person says otherwise. `stated`: what whoever gave it has said. Null as the answer: it has none.
   */
  async classOfFile(areaId: string, digest: string, texts: readonly string[] | null, stated: InformationClass | null = null): Promise<ClassSaid | null> {
    const rules = this.options.rulesOf(areaId)
    if (rules.length === 0) return null
    const bytes = this.digestsOf([`bytes ${digest}`])
    const prints = this.digestsOf(printsOf(texts ?? []))
    const part = await this.options.store.inArea(areaId, (tx) => findClassPrint(tx, digestsIn([...bytes, ...prints])), 'classes.file')
    const marked = texts && classOfValue(texts, rules)
    const to = highestClass([marked, part?.class, stated]) ?? (texts === null ? highestNamed(rules) : null)
    return to && { class: to, rank: rankOfClass(to), from: to === marked ? 'text' : to === part?.class ? 'copy' : stated ? 'person' : 'not_read', prints: restrictedClasses(rules).includes(to) ? [...bytes, ...prints] : bytes }
  }

  /** Whose text a page is: of a case, or of a file of a knowledge base with the class that the file has. */
  async ofPage(owner: { areaId: string; runId: string } | { areaId: string; file: { id: string } }): Promise<OfTexts> {
    if ('runId' in owner) return { runId: owner.runId }
    if (!this.isOn(owner.areaId)) return { textsOf: [] }
    const [file] = await this.options.store.inArea(owner.areaId, (tx) => classesOfFiles(tx, [owner.file.id]), 'classes.of_file')
    return { textsOf: [], ...(file?.class && { ofClass: file.class }) }
  }

  /**
   * Looks for a class in documents that nobody has looked at: in the head of each and in its text. A new one has the class of its markings already, and here it also gets what a
   * part of it is known by. `ids`: these now, because somebody is about to read them. `isWhole`: also those whose class has become one from which something follows. Returns how many there were.
   */
  async lookAtDocuments(areaId: string, { ids, isWhole = ids !== undefined, limit = ids?.length ?? 20 }: { ids?: readonly string[]; isWhole?: boolean; limit?: number } = {}): Promise<number> {
    const known = restrictedClasses(this.options.rulesOf(areaId))
    if (known.length === 0) return 0
    const { store } = this.options
    const found = await store.inArea(areaId, (tx) => documentsToClass(tx, { ...(isWhole && { known }), ...(ids && { ids }), limit }), 'classes.documents_to_class')
    for (const { id, fields } of found) await store.inArea(areaId, async (tx) => {
      const now = await holdDocumentClass(tx, id)
      if (now === null) return
      const texts = (await readDocumentParts(tx, id)).map(({ text }) => text)
      const prints = this.digestsOf(printsOf(texts))
      const part = await findClassPrint(tx, digestsIn(prints))
      const to = highestClass([now.class, classInDocument(fields, texts), part?.class])
      await setDocumentClass(tx, id, to)
      // also one without 12 words has something, which says that it was done
      if (to && known.includes(to)) await putClassPrints(tx, id, { class: to, rank: rankOfClass(to) }, [...this.digestsOf([`document ${id}`]), ...prints])
    }, 'classes.document')
    return found.length
  }

  /**
   * A case has got its class after something of it was kept elsewhere: a document that a step has put into a knowledge base has it too now, and what an agent has remembered of the case
   * comes back from the memory service of another company. In this database no other case reads that memory any more (`closedRuns`). Gives how many of each.
   */
  async followCases(areaId: string): Promise<{ documents: number; memory: number }> {
    const rules = this.options.rulesOf(areaId)
    const restricted = withUnmarked(rules, restrictedClasses(rules))
    if (restricted.length === 0) return { documents: 0, memory: 0 }
    const { store } = this.options
    const documents = (await store.inArea(areaId, (tx) => documentsBehindCase(tx), 'classes.behind_case')).filter((one) => highestClass([one.class, one.ofCase]) !== one.class)
    for (const { id, ofCase } of documents) await store.inArea(areaId, async (tx) => {
      const now = await holdDocumentClass(tx, id)
      // somebody looks at it once more, for what a part of it is known by
      if (now !== null && highestClass([now.class, ofCase]) !== now.class) await setDocumentClass(tx, id, ofCase, { isLooked: false })
    }, 'classes.document')
    return { documents: documents.length, memory: await store.inArea(areaId, (tx) => takeMemoryBack(tx, restricted), 'classes.follow') }
  }

  /** Under each key of the Runtime. New ones are written with all of them, so that a text is known again after the first key is another one. */
  private digestsOf(prints: readonly string[]): ClassPrint[] {
    return prints.flatMap((print) => this.digests(print).map(({ key, digest }) => ({ key, print: digest.slice(0, 32) })))
  }
}
const digestsIn = (prints: readonly ClassPrint[]): string[] => prints.map(({ print }) => print)

/** A case without a class counts as `unmarked` of the rules, so it goes where that one goes. */
function withUnmarked(rules: readonly ClassRules[], classes: readonly InformationClass[]): Array<InformationClass | null> {
  const unmarked = unmarkedClass(rules)
  return unmarked !== null && classes.includes(unmarked) ? [...classes, null] : [...classes]
}
