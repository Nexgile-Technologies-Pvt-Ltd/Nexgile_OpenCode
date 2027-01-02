/**
 * What the program does for the requests of people about their data (GRD-2, docs/agents/requests-of-people.md): it looks through every place in which the
 * Runtime keeps something, deletes what a person has said, and looks once more whether nothing is left. One of several programs works on a request at a
 * time, and another one goes on where it ended. A place that does not answer holds up no other: it is tried again, and the page says which one it is.
 */
import type { MemoryDesk } from '../agent-memory/index.ts'
import { AreaRounds } from '../clock/index.ts'
import { type KeptMessage, openMessage } from '../event-addresses/index.ts'
import type { Clock, Json, JsonObject } from '../contracts/index.ts'
import type { KeptDesk } from '../kept-values/index.ts'
import type { KnowledgeBases } from '../knowledge-bases/index.ts'
import { whileHeld } from '../knowledge-bases/held.ts'
import { addAreaEvent, CannotDecrypt, CaseIsHeld, CaseIsOpen, deletePersonalData, findCases, type ForgettingEngine, type FoundCase, type PersonText, personText, type RuntimeKeys, textsIn } from '../record/index.ts'
import { SecretUnreadable } from '../secrets/index.ts'
import { openLine, openListKey } from '../start-lists/index.ts'
import {
  type AreaActor, type AreaTx, areDocumentsOutside, conversationOfCase, countFinds, deleteChannelPerson, deleteEventMessage, deleteMemoryEntry, deleteMemoryProposal, dropEmptyMemory, dropUnseenFinds, emptyStartLine, endRequestWork, FIND_PLACES, type FindPlace, type FindRow, type FindWhy,
  getPersonRequest, holdPersonRequest, isDown, isEventMessageHeld, isMemoryHeld, isMemoryOutside, isTalkOutside, letGoPersonRequests, newHolder, nextFindToDelete, nextTryOfFinds, noteFind, noteRequestPlaces, pageBaseTexts, pageChannelPeople, pageEventMessages, pageKeptTexts, pageMemoryTexts,
  pageUnreadTexts, pagePeopleHere, pageStartLineTexts, pageProposalTexts, pageQuestionTexts, type PersonRequestRow, putFinds, removeKnownQuestions, type Store, takePersonRequest,
} from '../store/index.ts'
import { endRequest, openAbout, openWho, placesOf, sealAbout } from './desk.ts'
import { type About, type LookedPlace, type Places, waiting } from './kinds.ts'
import { todayIn } from './times.ts'

const MINUTE_MS = 60_000
/** The program that works on a request says so again and again. When it was killed, another one goes on after this time. */
const HELD_MS = 2 * MINUTE_MS
/** What did not go is tried again after so many minutes, and from the last on always after that many. */
const AGAIN_MINUTES = [1, 5, 15, 60, 360] as const
const PAGE = 200
/** One of them can have a megabyte. */
const MESSAGES = 20

export interface RequestWorkOptions {
  store: Store
  clock: Clock
  keys: RuntimeKeys
  /** The areas that have this part. */
  areas(): string[]
  timeZoneOf(areaId: string): string
  memory: Pick<MemoryDesk, 'list'>
  kept: Pick<KeptDesk, 'list' | 'get' | 'delete' | 'has' | 'drop'>
  bases: Pick<KnowledgeBases, 'eraseFor'>
  engine?: ForgettingEngine
  log: { info(event: string, details: Record<string, string | number>): void; warn(event: string, details: Record<string, string | number>): void }
  heldMs?: number
  everyMs?: number
}

/** Somebody has said something new about the request, or another program has it. What this one was about to write down is of no use any more. */
class NotOurs extends Error {}
type Gone = { state: 'gone' } | { state: 'delete'; why: FindWhy; about?: About }
const GONE: Gone = { state: 'gone' }
const waitsFor = (why: FindWhy): Gone => ({ state: 'delete', why })
interface Ours { areaId: string; number: number; holder: string; signal: AbortSignal; until: () => Date; texts: readonly PersonText[]; raw: readonly string[] }

export class RequestWork {
  private readonly rounds = new AreaRounds()
  private readonly heldMs: number

  constructor(private readonly options: RequestWorkOptions) {
    this.heldMs = options.heldMs ?? HELD_MS
  }

  /** There is something new in this area. */
  ring(areaId?: string): void {
    this.rounds.ring(areaId)
  }

  async run(signal: AbortSignal): Promise<void> {
    const { clock, areas, everyMs = MINUTE_MS, log } = this.options
    await this.rounds.run({ clock, everyMs, areas }, (areaId) => this.workIn(areaId, signal).catch((err: unknown) => {
      if (!signal.aborted) log.warn('person_requests_failed', { area: areaId, ...nameOf(err) })
    }), signal)
  }

  /** Does everything whose time has come in this area. */
  async workIn(areaId: string, outer: AbortSignal): Promise<void> {
    const { store, clock, keys } = this.options
    const holder = newHolder()
    while (!outer.aborted) {
      const now = clock.now()
      const row = await store.inArea(areaId, (tx) => takePersonRequest(tx, holder, { now, until: new Date(now.getTime() + this.heldMs) }), 'person_requests.take')
      if (!row) return
      const hold = (until: Date) => store.inArea(areaId, (tx) => holdPersonRequest(tx, row.number, holder, until), 'person_requests.hold')
      const letGo = () => store.inArea(areaId, (tx) => letGoPersonRequests(tx, holder), 'person_requests.let_go')
      await whileHeld({ clock, heldMs: this.heldMs }, outer, { hold, letGo }, async (signal, until) => {
        const raw = openWho(keys, areaId, row)!.texts
        const ours: Ours = { areaId, number: row.number, holder, signal, until, raw, texts: raw.map((text) => personText(text)) }
        try {
          if (row.work === 'look') await this.look(ours, row)
          else await this.delete(ours, row)
        } catch (err) {
          if (err instanceof NotOurs) return
          if (signal.aborted || isDown(err)) throw err
          // whatever it is, the requests behind this one do not wait for it
          this.options.log.warn('person_request_failed', { area: areaId, request: row.number, ...nameOf(err) })
          await store.inArea(areaId, (tx) => endRequestWork(tx, row.number, holder, { work: row.work, after: this.again(row.tries) }, clock.now()), 'person_requests.wait')
        }
      })
    }
  }

  private again(tries: number): Date {
    return new Date(this.options.clock.now().getTime() + AGAIN_MINUTES[Math.min(tries, AGAIN_MINUTES.length - 1)]! * MINUTE_MS)
  }

  /** Writes something down while the request is still ours. */
  private write<T>({ areaId, number, holder, signal, until }: Ours, work: (tx: AreaTx, at: Date) => Promise<T>): Promise<T> {
    signal.throwIfAborted()
    return this.options.store.inArea(areaId, async (tx) => {
      if (!(await holdPersonRequest(tx, number, holder, until()))) throw new NotOurs()
      return work(tx, this.options.clock.now())
    }, 'person_requests.work')
  }

  // ── looking ────────────────────────────────────────────────────────────────

  private async look(ours: Ours, row: PersonRequestRow): Promise<void> {
    const { clock, log } = this.options
    const places: Places = placesOf(row)!
    const note = async (place: FindPlace, now: LookedPlace, more: Partial<Pick<Places, 'events' | 'accounts'>> = {}): Promise<void> => {
      places.looked[place] = now
      Object.assign(places, more)
      const { looked, events, accounts } = places
      await this.write(ours, (tx, at) => noteRequestPlaces(tx, ours.number, ours.holder, { looked, events, accounts } as unknown as JsonObject, at))
    }
    for (const place of FIND_PLACES) {
      const before = places.looked[place]
      if (before.state === 'looked') continue
      const since = before.state === 'waits' ? clock.now().toISOString() : (before.since ?? clock.now().toISOString())
      const now: LookedPlace = before.state === 'waits' ? { state: 'looks', at: null, since } : { ...before, state: 'looks', since }
      await note(place, now)
      try {
        const more = await this.lookAt[place](ours, now, (step) => note(place, { ...now, ...step }))
        await this.write(ours, (tx) => dropUnseenFinds(tx, ours.number, place, new Date(since)))
        const { behind: _, ...last } = places.looked[place]
        await note(place, { ...last, state: 'looked', at: clock.now().toISOString() }, more)
      } catch (err) {
        if (err instanceof NotOurs || ours.signal.aborted || isDown(err)) throw err
        log.warn('person_request_place_failed', { area: ours.areaId, request: ours.number, place, ...nameOf(err) })
        await note(place, { ...places.looked[place], state: 'failed', at: clock.now().toISOString() })
      }
    }
    const isWhole = FIND_PLACES.every((place) => places.looked[place].state === 'looked')
    await this.write(ours, async (tx) => (isWhole ? this.endLook(tx, ours) : void (await endRequestWork(tx, ours.number, ours.holder, { work: 'look', after: this.again(row.tries) }, clock.now()))))
  }

  /** Every place was looked through. */
  private async endLook(tx: AreaTx, { areaId, number, holder }: Ours): Promise<void> {
    const { clock, timeZoneOf } = this.options
    // as it is now: somebody may have answered meanwhile
    const row = (await getPersonRequest(tx, number, { hold: true }))!
    const counts = await countFinds(tx, number)
    const has = (state: string): boolean => counts.some((one) => one.state === state)
    await endRequestWork(tx, number, holder, { work: has('delete') ? 'delete' : null }, clock.now())
    const found = Object.fromEntries([...Map.groupBy(counts, ({ place }) => place)].map(([place, some]) => [place, some.reduce((all, { count }) => all + count, 0)]))
    await addAreaEvent(tx, clock, { type: 'request.looked', v: 1, actor: { kind: 'system' }, details: { request: number, found } })
    if (row.state === 'answered' && !has('delete') && !has('found')) await endRequest(tx, clock, number, todayIn(timeZoneOf(areaId), clock.now()))
  }

  private put({ ...ours }: Ours, place: FindPlace, finds: ReadonlyArray<{ id: string; about: About; isGone?: boolean }>): Promise<void> {
    if (finds.length === 0) return Promise.resolve()
    const { keys } = this.options
    return this.write(ours, (tx, at) => putFinds(tx, ours.number, finds.map(({ id, about, isGone = false }) => ({ place, id, isGone, about: sealAbout(keys, ours.areaId, ours.number, { place, id }, about) })), at))
  }

  private readonly lookAt: { [place in FindPlace]: (ours: Ours, now: LookedPlace, step: (more: Partial<LookedPlace>) => Promise<void>) => Promise<Partial<Pick<Places, 'events' | 'accounts'>>> } = {
    cases: async (ours, now, step) => {
      const { store, keys } = this.options
      const before = now.behind ? (now.seen ?? 0) : 0
      let notRead = now.behind ? (now.notRead ?? 0) : 0
      const { runs, areaEvents } = await findCases({ store, keys }, ours.areaId, ours.texts, {
        found: (one) => this.put(ours, 'cases', [{ id: one.caseId, about: aboutCase(one), isGone: one.isForgotten }]),
        notRead: () => void notRead++,
        progress: ({ runs: seen, ofRuns, upTo }) => step({ seen: before + seen, of: Math.max(ofRuns, before + seen), behind: upTo, notRead }),
      }, now.behind ?? null)
      if (runs > 0 || notRead > 0) await step({ seen: before + runs, of: before + runs, notRead })
      return { events: areaEvents.length }
    },
    memory: async (ours) => {
      const { store } = this.options
      const about = await this.memoriesAbout(ours)
      const isAbout = ({ memory, subject }: { memory: string; subject: string }): boolean => about.has(memory) || (isPlain(subject) && has(ours, subject))
      for (let after: { memory: string; number: number; version: number } | null = null; ; ) {
        const page = await store.inArea(ours.areaId, (tx) => pageMemoryTexts(tx, after, PAGE), 'person_requests.memory')
        await this.put(ours, 'memory', page.flatMap((one) => {
          const isSubject = isAbout(one)
          return isSubject || has(ours, one.text)
            ? [{ id: `${one.memory}:${one.number}`, about: { in: 'memory' as const, memory: one.memory, entry: one.number, package: one.package, agent: one.agent, kind: one.kind, at: one.at.toISOString(), isSubject } }]
            : []
        }))
        if (page.length < PAGE) break
        after = page.at(-1)!
      }
      for (let after: string | null = null; ; ) {
        const page = await store.inArea(ours.areaId, (tx) => pageProposalTexts(tx, after, PAGE), 'person_requests.memory')
        await this.put(ours, 'memory', page.flatMap((one) =>
          isAbout(one) || has(ours, [one.text, one.sentence]) ? [{ id: `proposal:${one.id}`, about: { in: 'proposal' as const, memory: one.memory, package: one.package, agent: one.agent, kind: one.kind, at: one.at.toISOString() } }] : []))
        if (page.length < PAGE) return {}
        after = page.at(-1)!.id
      }
    },
    kept: async (ours) => {
      const { store } = this.options
      const about = await this.keptAbout(ours)
      for (let after: string | null = null; ; ) {
        const page = await store.inArea(ours.areaId, (tx) => pageKeptTexts(tx, after, PAGE), 'person_requests.kept')
        await this.put(ours, 'kept', page.flatMap((one) =>
          about.has(one.id) || has(ours, [isPlain(one.key) ? one.key : '', one.value, one.changes]) ? [{ id: one.id, about: { in: 'kept' as const, package: one.package, workflow: one.workflow, name: one.name, at: one.changedAt.toISOString() } }] : []))
        for (const { id, value, package: name, workflow, name: of } of page) {
          if (value !== null) continue
          for (const [i, entry] of ours.raw.entries()) {
            const there = await this.options.kept.has(ours.areaId, id, entry)
            if (there !== 'gone' && there.wasThere) await this.put(ours, 'kept', [{ id: `${id}:entry:${i}`, about: { in: 'entry', kept: id, package: name, workflow, name: of, entry } }])
          }
        }
        if (page.length < PAGE) return {}
        after = page.at(-1)!.id
      }
    },
    bases: async (ours) => {
      const { store } = this.options
      for (let after: { document: string; number: number } | null = null; ; ) {
        const page = await store.inArea(ours.areaId, (tx) => pageBaseTexts(tx, after, PAGE), 'person_requests.bases')
        const found = page.filter((one) => has(ours, [one.name, one.title, one.text, one.about]))
        // several versions of one document are one find
        await this.put(ours, 'bases', [...new Map(found.map((one) => [documentId(one), one])).entries()].map(([id, { base, baseTitle, name, title }]) => ({ id, about: { in: 'document' as const, base, baseTitle, name, title } })))
        if (page.length < PAGE) break
        after = page.at(-1)!
      }
      for (let after: string | null = null; ; ) {
        const page = await store.inArea(ours.areaId, (tx) => pageUnreadTexts(tx, after, PAGE), 'person_requests.bases')
        const found = page.filter((one) => has(ours, [one.name, one.title, one.about]))
        await this.put(ours, 'bases', [...new Map(found.map((one) => [documentId(one), one])).entries()].map(([id, { base, baseTitle, name, title }]) => ({ id, about: { in: 'document' as const, base, baseTitle, name, title } })))
        if (page.length < PAGE) break
        after = page.at(-1)!.id
      }
      for (let after: string | null = null; ; ) {
        const page = await store.inArea(ours.areaId, (tx) => pageQuestionTexts(tx, after, PAGE), 'person_requests.bases')
        await this.put(ours, 'bases', page.flatMap(({ id, base, baseTitle, question, draft, marks }) => (has(ours, [question, draft, ...marks]) ? [{ id: `question:${id}`, about: { in: 'question' as const, base, baseTitle, question, marked: marks.filter((one) => has(ours, one)) } }] : [])))
        if (page.length < PAGE) return {}
        after = page.at(-1)!.id
      }
    },
    channels: async (ours) => {
      const { store } = this.options
      for (let after: string | null = null; ; ) {
        const page = await store.inArea(ours.areaId, (tx) => pageChannelPeople(tx, after, PAGE), 'person_requests.channels')
        await this.put(ours, 'channels', page.flatMap((one) => (has(ours, [one.name, one.outsideId]) ? [{ id: one.id, about: { in: 'channel' as const, kind: one.kind, name: one.name, hasAccount: one.hasAccount, at: one.lastAt.toISOString() } }] : [])))
        if (page.length < PAGE) break
        after = page.at(-1)!.id
      }
      let accounts = 0
      for (let after: string | null = null; ; ) {
        const page = await store.inArea(ours.areaId, (tx) => pagePeopleHere(tx, after, PAGE), 'person_requests.people')
        accounts += page.filter((one) => has(ours, [one.name, one.email])).length
        if (page.length < PAGE) return { accounts }
        after = page.at(-1)!.id
      }
    },
    messages: async (ours, _, step) => {
      const { store, keys } = this.options
      let notRead = 0
      for (let after: string | null = null; ; ) {
        const page = await store.inArea(ours.areaId, (tx) => pageEventMessages(tx, after, MESSAGES), 'person_requests.messages')
        const found = page.filter((row) => {
          try {
            return has(ours, wordsOfMessage(openMessage(keys, ours.areaId, row)))
          } catch (err) {
            // its key is lost, or its bytes are
            if (!(err instanceof CannotDecrypt || err instanceof SecretUnreadable)) throw err
            notRead++
            return false
          }
        })
        await this.put(ours, 'messages', found.map(({ id, address, arrival, at }) => ({ id, about: { in: 'message' as const, address, arrival, at: at.toISOString() } })))
        if (page.length < MESSAGES) break
        after = page.at(-1)!.id
      }
      if (notRead > 0) await step({ notRead })
      return {}
    },
    starts: async (ours, _, step) => {
      const { store, keys } = this.options
      let notRead = 0
      let listKey: { of: string; key: Uint8Array | null } | null = null
      for (let after: { list: string; line: number } | null = null; ; ) {
        const page = await store.inArea(ours.areaId, (tx) => pageStartLineTexts(tx, after, PAGE), 'person_requests.start_lines')
        const found = page.filter(({ list, line, key, input, says }) => {
          if (says !== null && has(ours, says)) return true
          if (!input || !key) return false
          try {
            if (listKey?.of !== list) {
              // one that cannot be opened is not tried again for each of its lines
              listKey = { of: list, key: null }
              listKey.key = openListKey(keys, ours.areaId, list, key)
            }
            if (listKey.key !== null) return has(ours, openLine(listKey.key, ours.areaId, list, line, input))
          } catch (err) {
            if (!(err instanceof CannotDecrypt || err instanceof SecretUnreadable)) throw err
          }
          notRead++
          return false
        })
        await this.put(ours, 'starts', found.map(({ list, line, name, package: of, workflow, input, madeAt }) =>
          ({ id: `line:${list}:${line}`, about: { in: 'line' as const, list, name, line, package: of, workflow, waits: input !== null, at: madeAt.toISOString() } })))
        if (page.length < PAGE) break
        after = page.at(-1)!
      }
      if (notRead > 0) await step({ notRead })
      return {}
    },
  }

  /** The memories whose subject one of the texts is. The number of an account that the area hides is found by its digest, and by nothing else. */
  private async memoriesAbout({ areaId, raw, signal }: Ours): Promise<Set<string>> {
    const found = new Set<string>()
    for (const text of raw) {
      for (let after: { changedAt: Date; id: string } | null = null; ; ) {
        signal.throwIfAborted()
        const { memories } = await this.options.memory.list(areaId, { text, package: null, agent: null, onlySubjects: true, after, limit: PAGE })
        // of one that can be read, more than a part of a longer number has to be the same
        for (const { id, about } of memories) if (about !== null && about.is !== 'plain') found.add(id)
        if (memories.length <= PAGE) break
        after = memories[PAGE - 1]!
      }
    }
    return found
  }
  private async keptAbout({ areaId, raw, signal }: Ours): Promise<Set<string>> {
    const found = new Set<string>()
    for (const text of raw) {
      for (let after: { changedAt: Date; id: string } | null = null; ; ) {
        signal.throwIfAborted()
        const { values } = await this.options.kept.list(areaId, { text, package: null, workflow: null, after, limit: PAGE })
        for (const { id, key, value } of values) if (key !== null && key.is !== 'plain' && !textHasIt(text, value)) found.add(id)
        if (values.length <= PAGE) break
        after = values[PAGE - 1]!
      }
    }
    return found
  }

  // ── deleting ───────────────────────────────────────────────────────────────

  private async delete(ours: Ours, row: PersonRequestRow): Promise<void> {
    const { store, clock, keys, log } = this.options
    const { areaId, number, holder, signal } = ours
    for (;;) {
      signal.throwIfAborted()
      const next = await store.inArea(areaId, (tx) => nextFindToDelete(tx, number, clock.now()), 'person_requests.next')
      if (!next) break
      const about = openAbout(keys, areaId, number, next)
      let end: Gone
      try {
        end = await this.deleteOne(ours, next, about)
      } catch (err) {
        if (signal.aborted || isDown(err)) throw err
        log.warn('person_request_find_failed', { area: areaId, request: number, place: next.place, ...nameOf(err) })
        end = waitsFor('away')
      }
      await this.write(ours, (tx, at) => noteFind(tx, number, next, {
        state: end.state, why: end.state === 'delete' ? end.why : null, after: end.state === 'delete' ? this.again(next.tries) : null,
        ...(end.state === 'delete' && end.about && { about: sealAbout(keys, areaId, number, next, end.about) }),
      }, at))
    }
    await this.write(ours, async (tx, at) => {
      const again = await nextTryOfFinds(tx, number)
      if (again) return void (await endRequestWork(tx, number, holder, { work: 'delete', after: again }, at))
      // whether nothing is left is looked at, and not assumed
      await noteRequestPlaces(tx, number, holder, { looked: waiting() as unknown as JsonObject }, at)
      await endRequestWork(tx, number, holder, { work: 'look' }, at)
    })
    log.info('person_request_deleted', { area: areaId, request: row.number })
  }

  private async deleteOne({ areaId, number }: Ours, { id, by }: FindRow, about: About): Promise<Gone> {
    const { store, clock, keys, engine, kept, bases } = this.options
    const actor: AreaActor = by === null ? { kind: 'system' } : { kind: 'person', id: by }
    const reason = `request ${number}`
    switch (about.in) {
      case 'case':
        try {
          await deletePersonalData({ store, clock, keys, ...(engine && { engine }) }, areaId, id, { actor, reason, documents: 'keep' })
        } catch (err) {
          if (err instanceof CaseIsOpen) return waitsFor('open')
          if (err instanceof CaseIsHeld) return waitsFor('held')
          throw err
        }
        return store.inArea(areaId, async (tx) => {
          const talk = await conversationOfCase(tx, id)
          return talk !== null && (await isTalkOutside(tx, talk)) ? waitsFor('outside') : GONE
        }, 'person_requests.after_case')
      case 'memory':
        return store.inArea(areaId, async (tx) => {
          const { memory, entry } = about
          if (await deleteMemoryEntry(tx, memory, entry)) {
            await addAreaEvent(tx, clock, { type: 'memory.entry_deleted', v: 1, actor, details: { memory, package: about.package, agent: about.agent, entry: String(entry), reason } })
            if (about.isSubject) await dropEmptyMemory(tx, memory)
          } else if (await isMemoryHeld(tx, memory, entry)) return waitsFor('held')
          return (await isMemoryOutside(tx, memory, entry)) ? waitsFor('outside') : GONE
        }, 'person_requests.memory_delete')
      case 'proposal':
        return store.inArea(areaId, async (tx) => {
          const proposal = id.slice('proposal:'.length)
          if (await deleteMemoryProposal(tx, proposal)) await addAreaEvent(tx, clock, { type: 'memory.proposal_deleted', v: 1, actor, details: { memory: about.memory, package: about.package, agent: about.agent, proposal, reason } })
          return GONE
        }, 'person_requests.memory_delete')
      case 'kept':
        for (;;) {
          const now = await kept.get(areaId, id)
          // a run may write it in between
          if (!now || (await kept.delete(areaId, id, now.kept.value === null ? null : now.kept.version, reason, actor)) !== 'changed') return GONE
        }
      case 'entry':
        if (by === null) return GONE
        await kept.drop(areaId, about.kept, { entry: about.entry, reason }, { kind: 'person', id: by })
        return GONE
      case 'document': {
        const gone = await bases.eraseFor(areaId, by === null ? { kind: 'system', id: reason } : { kind: 'person', id: by }, about.base, about.name)
        const ids = [...new Set([...(about.ids ?? []), ...gone])]
        return (await store.inArea(areaId, (tx) => areDocumentsOutside(tx, ids), 'person_requests.after_document')) ? { state: 'delete', why: 'outside', about: { ...about, ids } } : GONE
      }
      case 'question':
        return store.inArea(areaId, async (tx) => {
          const questions = await removeKnownQuestions(tx, about.base, [id.slice('question:'.length)])
          if (questions > 0) await addAreaEvent(tx, clock, { type: 'base.questions_changed', v: 1, actor, details: { base: about.base, what: 'removed', questions } })
          return GONE
        }, 'person_requests.question_delete')
      case 'channel':
        return store.inArea(areaId, async (tx) => {
          if (await deleteChannelPerson(tx, id)) await addAreaEvent(tx, clock, { type: 'channel.person_forgotten', v: 1, actor, details: { channel: about.kind, reason } })
          return GONE
        }, 'person_requests.channel_delete')
      case 'message':
        return store.inArea(areaId, async (tx) => {
          if (await isEventMessageHeld(tx, id)) return waitsFor('held')
          if (await deleteEventMessage(tx, id)) await addAreaEvent(tx, clock, { type: 'event_address.message_deleted', v: 1, actor, details: { address: about.address, message: id, reason } })
          return GONE
        }, 'person_requests.message_delete')
      case 'line':
        // one that has begun meanwhile is a case, and the last look finds it
        return store.inArea(areaId, async (tx) => {
          if (await emptyStartLine(tx, about)) await addAreaEvent(tx, clock, { type: 'start_list.line_deleted', v: 1, actor, details: { list: about.list, line: about.line, reason } })
          return GONE
        }, 'person_requests.line_delete')
    }
  }
}

const has = ({ texts }: Pick<Ours, 'texts'>, value: Json): boolean => textsIn(texts, value).length > 0
const textHasIt = (text: string, value: Json): boolean => textsIn([personText(text)], value).length > 0
/** A form of a page that nobody could read or prove stands there as it came: `name=Rosa+Beispiel`. */
const wordsOfMessage = ({ headers, type, body, text }: KeptMessage): Json =>
  [headers, body ?? null, text === undefined ? null : type?.includes('x-www-form-urlencoded') ? [...new URLSearchParams(text)].flat() : text]
/** Not a digest of something that the area hides, or that is too long. */
const isPlain = (subject: string): boolean => !/^(hidden|sha256):/.test(subject)
/** The name of a document can be the name of a person, and an id stands in addresses. */
const documentId = ({ base, name }: { base: string; name: string }): string => `document:${new Bun.CryptoHasher('sha256').update(JSON.stringify([base, name])).digest('hex')}`
const nameOf = (err: unknown): { problem: string; code: string } => ({ problem: err instanceof Error ? err.name : 'unknown', code: String((err as { code?: unknown } | null)?.code ?? '') })

const aboutCase = ({ key, package: name, workflow, isTry, runs, openRuns, from, to, places, morePlaces }: FoundCase): About => ({
  in: 'case', key, package: name, workflow, isTry, runs, openRuns, from: from.toISOString(), to: to.toISOString(), where: [...new Set(places.map((one) => (one.in === 'row' ? one.what : one.in)))], more: morePlaces,
})
