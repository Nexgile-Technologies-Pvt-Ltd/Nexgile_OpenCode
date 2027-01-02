/**
 * The life of an entry of the company map as the guides tell it (docs/cloud/company-map.md, "The life of an entry"; company-map-versions.md, "Go back"), written a second time beside the product and
 * without any of its code. The tests by chance (life-by-chance.integration.ts) ask both the same, and hold what comes out against each other.
 */
export type Content = Readonly<Record<string, unknown>>
export interface Somebody {
  name: string
  id: string
  writes: boolean
  approves: boolean
  /** The sources that they may ask. `all`: also one that nobody connected, as whoever looks after the databases. */
  sources: readonly string[]
  all: boolean
}
/** What counts, or counted until somebody stopped it. */
/** Of each of these one source has to be open: `crm`, or `crm|hr` for a thing that lies in both. */
type Needs = ReadonlySet<string>
export interface Text {
  content: Content
  state: 'approved' | 'outdated'
  byProgram: boolean
  writers: ReadonlySet<string>
  approvers: ReadonlySet<string>
  /** What somebody has to be allowed to ask who reads it. It stays as it was when something else counts. */
  needs: Needs
}
export interface Entry {
  content: Content
  state: 'draft' | 'approved' | 'outdated'
  isOut: boolean
  /** The approved text beside which a change waits, or waited when somebody took it out. */
  inUse: Content | null
  writers: ReadonlySet<string>
  /** The person who put this text there last. Null: it came in a file, and nobody has touched it since. */
  hand: string | null
  /** What waits beside it until somebody takes it over or turns it down, and who sent it. */
  beside: ReadonlyArray<{ content: Content; by: string }>
  /** What somebody turned down. It does not come again. */
  turnedDown: readonly Content[]
  /** Who approved this text so far, while somebody else still has to. */
  given: ReadonlySet<string>
  leaving: boolean
  area: string | null
  revision: number
  text: Text | null
}
export interface Filed { key: string; content: Content; area: string | null }
export type Drawn = { do: 'make'; key: string; content: Content } | { do: 'change'; key: string; revision: number; content: Content } | { do: 'take_out'; key: string; revision: number }
export const NOTHING = { new: 0, changed: 0, same: 0, waits: 0, older: 0, refused: 0, out: 0, areas: 0, missing: 0 }
interface Version { at: string; texts: ReadonlyMap<string, Text> }

export type Act =
  | { do: 'add'; key: string; content: Content }
  | { do: 'change'; key: string; revision: number; content: Content }
  | { do: 'approve' | 'take_out'; keys: ReadonlyArray<{ key: string; revision: number }>; together: boolean }
  | { do: 'reject'; keys: ReadonlyArray<{ key: string; revision: number; means: 'back' | 'out' }>; together: boolean }
  | { do: 'stop' | 'want_out' | 'keep' | 'bring_back'; key: string; revision: number }
  | { do: 'area'; keys: ReadonlyArray<{ key: string; revision: number }>; together: boolean; area: string }
  | { do: 'give'; keys: ReadonlyArray<{ key: string; revision: number }>; together: boolean; owner: string }
  /** Everything that somebody changed in the graph, saved with one press. */
  | { do: 'graph'; entries: readonly Drawn[]; approve: boolean }
  /** `isOld`: something changed since then that they see. Left out: nobody knows here. */
  | { do: 'back'; to: string; seen: string; isOld?: boolean; keys: readonly string[] | null }
  | { do: 'people'; people: number }
  | { do: 'take' | 'turn_down'; key: string; revision: number; content: Content }
  /** The map as files. `again`: also what counted once, or was refused. `asToken`: a program sends them in the name of this person, and nobody has compared them. */
  | { do: 'files'; files: readonly Filed[]; again: boolean; asToken: boolean }
  /** The daily look at the sources found that these are not right any more. */
  | { do: 'program'; keys: readonly string[] }

/** The same content, whatever the order of its fields. */
export const same = (a: unknown, b: unknown): boolean => written(a) === written(b)
export const written = (value: unknown): string =>
  Array.isArray(value) ? `[${value.map(written).join()}]` : typeof value === 'object' && value !== null ? `{${Object.entries(value).filter(([, one]) => one !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, one]) => `${key}:${written(one)}`).join()}}` : JSON.stringify(value)

const at = (value: unknown, ...path: readonly string[]): unknown => path.reduce<unknown>((now, key) => (now as Content | undefined)?.[key], value)
const TWINS: Readonly<Record<string, string>> = { object: 'thing', thing: 'object', read: 'action', action: 'read' }
/** The sources that a content names by itself. */
const ownSources = (content: Content): string[] => [at(content, 'source', 'kind') === 'database' ? at(content, 'source', 'ref') : null, at(content, 'questions', 'connection'), content.connection].filter((one): one is string => typeof one === 'string')
/** Where a thing lies: in each of these sources as a row of one object. */
const partsOf = (content: Content): Array<{ source: string; object: string }> => Object.entries((content.in ?? {}) as Record<string, { object: string }>).map(([source, { object }]) => ({ source, object }))
/** The entries that it names. */
const namesIn = (key: string, content: Content): string[] => {
  if (key.startsWith('thing/')) return partsOf(content).map(({ object }) => `object/${object}`)
  const objects = key.startsWith('link/') ? [at(content, 'from', 'object'), at(content, 'to', 'object')] : key.startsWith('object/') ? [] : [content.object]
  return [...objects.map((id) => `object/${String(id)}`), ...(key.startsWith('action/') ? [`read/${String(at(content, 'check', 'read'))}`] : [])]
}

/** The same content, where the entries that it names are called otherwise. */
const withNames = (key: string, content: Content, called: ReadonlyMap<string, string>): Content => {
  if (called.size === 0) return content
  const idOf = (id: unknown, kind = 'object') => (called.get(`${kind}/${String(id)}`) ?? `/${String(id)}`).split('/')[1]
  const end = (one: unknown) => (one === undefined ? {} : { ...(one as Content), object: idOf((one as Content).object) })
  if (key.startsWith('thing/')) return { ...content, in: Object.fromEntries(Object.entries((content.in ?? {}) as Content).map(([source, one]) => [source, end(one)])) }
  if (key.startsWith('link/')) return { ...content, from: end(content.from), to: end(content.to) }
  return { ...content, ...(content.object !== undefined && { object: idOf(content.object) }), ...(content.check !== undefined && { check: { ...(content.check as Content), read: idOf(at(content, 'check', 'read'), 'read') } }) }
}

/** Why something is not done. `gone`: the map has no such entry for this person. */
export class No extends Error {}
const no = (why: string): never => { throw new No(why) }

/** An entry that is new. `hand`: who wrote it, or null for what came in a file. */
const started = (content: Content, writer: string, hand: string | null, area: string | null): Entry =>
  ({ content, state: 'draft', isOut: false, inUse: null, writers: new Set([writer]), hand, beside: [], turnedDown: [], given: new Set(), leaving: false, area, revision: 1, text: null })

/** The change that waited goes on waiting, and there is nothing any more that it could go back to. */
const stopped = (entry: Entry, byProgram: boolean): Partial<Entry> =>
  ({ state: entry.inUse ? 'draft' : 'outdated', inUse: null, writers: new Set([...entry.writers, ...entry.text!.writers]), given: new Set(), text: { ...entry.text!, state: 'outdated', byProgram } })

export class MapByRules {
  entries = new Map<string, Entry>()
  versions: Version[] = []
  peopleForFinal = 2
  /** What the last files did. */
  compared = NOTHING
  /** Every text of an entry that ever counted, and every one that somebody refused. */
  private counted = new Map<string, Content[]>()
  private refused = new Map<string, Content[]>()

  /** Everything that counts now. */
  texts = (): Map<string, Text> => new Map([...this.entries].flatMap(([key, { text }]) => (text ? [[key, text] as const] : [])))

  /** What is written of this entry, or what counts of it. What nothing counts of stands there as it is written. */
  private contentsOf = ({ content, inUse, text }: Entry, counting: boolean): Content[] => (counting && text ? [text.content] : [content, ...(inUse ? [inUse] : [])])
  /** For each part of a thing the sources that somebody has to be allowed to ask to see it: the one that it names, and those of its object. */
  private parts = (content: Content, counting: boolean): Array<{ source: string; needs: string[] }> => partsOf(content).map(({ source, object }) => {
    const entry = this.entries.get(`object/${object}`)
    return { source, needs: [...new Set([source, ...(entry ? this.contentsOf(entry, counting).flatMap(ownSources) : [])])] }
  })
  /** An entry rests on its own sources and on everything that it names. A thing is there for whoever sees one of its parts. `counting`: of the text that counts. */
  private needs(key: string, counting: boolean, seen = new Set<string>()): Set<string> {
    const entry = this.entries.get(key)
    if (!entry || seen.has(key)) return new Set()
    seen.add(key)
    return new Set(this.contentsOf(entry, counting).flatMap((content) => {
      if (!key.startsWith('thing/')) return [...ownSources(content), ...namesIn(key, content).flatMap((name) => [...this.needs(name, counting, seen)])]
      return this.parts(content, counting).reduce<string[][]>((all, { needs }) => all.flatMap((one) => needs.map((source) => [...one, source])), [[]]).map((one) => one.join('|'))
    }))
  }
  private mayAsk = (who: Somebody, needs: Iterable<string>): boolean => who.all || [...needs].every((one) => one.split('|').some((source) => who.sources.includes(source)))
  mayRead = (who: Somebody, text: Text | undefined): boolean => text !== undefined && this.mayAsk(who, text.needs)
  private isOpen = (who: Somebody, key: string, counting: boolean): boolean => this.mayAsk(who, this.needs(key, counting))
  /** The parts of a thing that they see, by the names of the sources. */
  partsFor = (who: Somebody, content: Content, counting: boolean): string[] => this.parts(content, counting).filter(({ needs }) => this.mayAsk(who, needs)).map(({ source }) => source)
  /** The tables of a thing that they see, and that are in the map. */
  objectsFor(who: Somebody, content: Content, counting: boolean): string[] {
    const seen = this.partsFor(who, content, counting)
    return [...new Set(partsOf(content).filter(({ source }) => seen.includes(source)).map(({ object }) => object))].filter((object) => (this.seesEntry(who, `object/${object}`) ? !this.entries.get(`object/${object}`)!.isOut : this.seesText(who, `object/${object}`))).sort()
  }
  private isWhole = (who: Somebody, contents: readonly Content[], counting: boolean): boolean => contents.every((content) => this.partsFor(who, content, counting).length === partsOf(content).length)
  isWholeFor = (who: Somebody, key: string): boolean => this.isWhole(who, this.contentsOf(this.entries.get(key)!, false), false)
  seesEntry = (who: Somebody, key: string): boolean => (who.writes || who.approves) && this.entries.has(key) && this.isOpen(who, key, false)
  seesText = (who: Somebody, key: string): boolean => this.entries.get(key)?.text != null && this.isOpen(who, key, true)

  /** How many people an entry needs: only what cannot be taken back needs more than one. */
  private needed = (key: string): number => (key.startsWith('action/') ? this.peopleForFinal : 1)
  private isComplete = (who: Somebody, key: string, content: Content): boolean => namesIn(key, content).every((name) => this.seesEntry(who, name) && !this.entries.get(name)!.isOut)

  /** What somebody reads of a content: of a thing only the parts that they see. */
  private cut(who: Somebody, content: Content, counting: boolean): Content {
    if (content.in === undefined) return content
    const seen = this.partsFor(who, content, counting)
    const { in: parts, leading, ...rest } = content
    return { ...rest, in: Object.fromEntries(Object.entries(parts as Content).filter(([name]) => seen.includes(name))), ...(seen.includes(String(leading)) && { leading }) }
  }
  /** What somebody reads of a text that counts, or that counted once. */
  private cutFor = (who: Somebody, text: Text | undefined): unknown => (!text || !this.mayRead(who, text) ? null : [text.state, this.cut(who, text.content, true)])
  /** What somebody reads of an entry that is in the map: what is written, or only what counts. */
  shown(who: Somebody, key: string): Content | null {
    const entry = this.entries.get(key)
    if (entry && this.seesEntry(who, key)) return entry.isOut ? null : this.cut(who, entry.content, false)
    return entry?.text && this.seesText(who, key) ? this.cut(who, entry.text.content, true) : null
  }
  /** What counts now, as they read it. */
  counting = (who: Somebody): Map<string, Content> => new Map([...this.texts()].flatMap(([key, text]) => (this.mayRead(who, text) ? [[key, this.cut(who, text.content, true)] as const] : [])))
  /** What waits beside an entry, and is for them: they may ask everything that it rests on. */
  besideFor = (who: Somebody, key: string): Content[] => (this.entries.get(key)?.beside ?? []).map(({ content }) => content)
    .filter((content) => who.all || (ownSources(content).every((one) => who.sources.includes(one)) && this.isWhole(who, [content], false) && namesIn(key, content).every((name) => !this.entries.has(name) || this.seesEntry(who, name))))
  /** The versions in which something changed that they see, the last one first. */
  versionsFor = (who: Somebody): string[] => this.versions.filter(({ texts }, index) => {
    const before = this.versions[index - 1]?.texts ?? new Map<string, Text>()
    return [...new Set([...texts.keys(), ...before.keys()])].some((key) => texts.get(key) !== before.get(key) && (who.all || !same(this.cutFor(who, texts.get(key)), this.cutFor(who, before.get(key)))))
  }).map(({ at: made }) => made).reverse()
  /** What became another text in a version, for whoever looks for a mistake. */
  changedIn = (at: string): string => {
    const index = this.versions.findIndex((one) => one.at === at)
    const [now, before] = [this.versions[index]!.texts, this.versions[index - 1]?.texts ?? new Map<string, Text>()]
    const words = (text: Text | undefined) => text && `${text.state} ${written(text.content).slice(0, 200)} for ${[...text.needs].join(' ')}`
    return [...new Set([...now.keys(), ...before.keys()])].filter((key) => now.get(key) !== before.get(key)).map((key) => `${key}: ${words(before.get(key))} → ${words(now.get(key))}`).join('; ')
  }
  /** These entries, for whoever looks for a mistake. */
  about = (who: Somebody, keys: readonly string[]): string[] => keys.map((key) => {
    const entry = this.entries.get(key)
    return entry ? `${key} is ${entry.isOut ? 'out' : entry.state} as ${written(entry.content).slice(0, 300)}, and ${written(entry.text?.content)?.slice(0, 300)} counts, seen: ${this.seesEntry(who, key)} ${this.seesText(who, key)}` : `${key} is new`
  })
  /** What somebody reads of an entry as it is written now, and whether there is more. */
  page = (who: Somebody, key: string): { parts: string[]; more: boolean } => {
    const entry = this.entries.get(key)!
    return { parts: this.partsFor(who, entry.content, false).sort(), more: !this.isWhole(who, this.contentsOf(entry, false), false) || this.besideFor(who, key).length < entry.beside.length }
  }

  private opened(who: Somebody, key: string, revision: number): Entry {
    if (!who.writes && !who.approves) no('no right')
    if (!this.seesEntry(who, key)) no(this.seesText(who, key) ? 'more' : 'gone')
    const entry = this.entries.get(key)!
    // nobody decides about a part that they do not see, neither of what is written nor of what it would take the place of
    if (!this.isWhole(who, this.contentsOf(entry, false), false)) no('more')
    if (entry.revision !== revision) no('changed')
    return entry
  }

  /** Does it, or throws `No` and leaves everything as it was. Returns whether something else counts afterwards. */
  act(who: Somebody, act: Act, when: string): boolean {
    const next = new Map<string, Entry>()
    /** What was written is another revision. `texts`: what counts after it. */
    const write = (key: string, entry: Entry, change: Partial<Entry>) => { next.set(key, { ...entry, ...change, revision: entry.revision + 1 }) }
    const before = this.texts()
    const refused: Array<[string, Content]> = []
    switch (act.do) {
      case 'add': {
        if (!who.writes) no('no right')
        if (this.seesEntry(who, act.key) || this.seesText(who, act.key)) no('taken')
        // an id that is taken by something which they do not see is given with a number behind it, and nothing is said
        const key = this.entries.has(act.key) ? this.free(act.key, (one) => this.entries.has(one)) : act.key
        this.onlyOpen(who, act.key, act.content, null)
        next.set(key, started({ ...act.content, id: key.split('/')[1] }, who.id, who.id, null))
        break
      }
      case 'change': {
        const entry = this.opened(who, act.key, act.revision)
        if (!who.writes) no('no right')
        if (entry.isOut) no('taken_out')
        if (same(entry.content, act.content)) return false
        this.onlyOpen(who, act.key, act.content, entry.content)
        write(act.key, entry, this.over(entry, act.content, who, []))
        break
      }
      case 'take': case 'turn_down': {
        const entry = this.opened(who, act.key, act.revision)
        if (!who.writes) no('no right')
        if (entry.isOut) no('taken_out')
        const taken = this.besideFor(who, act.key).some((one) => same(one, act.content)) ? entry.beside.find(({ content }) => same(content, act.content)) : undefined
        if (!taken) return no('no_such_proposal')
        const beside = entry.beside.filter((one) => one !== taken)
        write(act.key, entry, act.do === 'take' ? { ...this.over(entry, act.content, who, [taken.by]), beside } : { beside, turnedDown: [...entry.turnedDown.filter((one) => !same(one, act.content)), act.content] })
        break
      }
      case 'files':
        this.bringIn(who, act, next, write)
        break
      case 'approve':
        if (!who.approves) no('no right')
        for (const { key, revision } of act.keys) {
          const entry = this.opened(who, key, revision)
          // money and actions go one by one, and so does what brings tables together by fields that nobody let be used for it
          if (act.together && (/^(number|action|link)\//.test(key) || partsOf(entry.content).length > 1)) no('alone')
          if (entry.isOut || entry.state === 'approved') no('nothing_to_approve')
          if (!this.isComplete(who, key, entry.content)) no('not_complete')
          if (entry.writers.has(who.id)) no('you_wrote')
          if (entry.given.has(who.id)) no('you_did')
          const given = new Set([...entry.given, who.id])
          if (given.size < this.needed(key)) { next.set(key, { ...entry, given }); continue }
          write(key, entry, { state: 'approved', inUse: null, writers: new Set(), given: new Set(), text: { content: entry.content, state: 'approved', byProgram: false, writers: entry.writers, approvers: given, needs: new Set() } })
        }
        break
      case 'reject':
        if (act.together && !who.approves) no('no right')
        for (const { key, revision, means } of act.keys) {
          const entry = this.opened(who, key, revision)
          if (entry.isOut) no('taken_out')
          if (entry.state === 'approved') no('nothing_to_reject')
          if (means !== (entry.inUse ? 'back' : 'out')) no('changed')
          refused.push([key, entry.content])
          const isOwn = entry.writers.size === 1 && entry.writers.has(who.id) && entry.state === 'draft'
          if (!isOwn && !who.approves) no('no right')
          if (entry.inUse) write(key, entry, { content: entry.inUse, state: 'approved', inUse: null, writers: new Set(), hand: who.id, given: new Set() })
          else this.out(entry, (change) => write(key, entry, change))
        }
        break
      case 'take_out':
        for (const { key, revision } of act.keys) {
          const entry = this.opened(who, key, revision)
          if (entry.isOut) no('taken_out')
          if (entry.state === 'draft' && !entry.inUse ? !who.writes : !who.approves) no('no right')
          this.out(entry, (change) => write(key, entry, change))
        }
        break
      case 'want_out': {
        const entry = this.opened(who, act.key, act.revision)
        if (!who.writes) no('no right')
        if (entry.isOut) no('taken_out')
        if (entry.state === 'draft' && !entry.inUse) this.out(entry, (change) => write(act.key, entry, change))
        else if (!entry.leaving) write(act.key, entry, { leaving: true })
        break
      }
      case 'keep': {
        const entry = this.opened(who, act.key, act.revision)
        if (!entry.leaving) no('not_leaving')
        write(act.key, entry, { leaving: false })
        break
      }
      case 'stop': {
        const entry = this.opened(who, act.key, act.revision)
        if (!who.approves) no('no right')
        if (entry.text?.state !== 'approved') no('nothing_to_stop')
        write(act.key, entry, stopped(entry, false))
        break
      }
      case 'program':
        for (const key of act.keys) { const entry = this.entries.get(key); if (entry?.text?.state === 'approved') write(key, entry, stopped(entry, true)) }
        break
      case 'bring_back': {
        const entry = this.opened(who, act.key, act.revision)
        if (!who.writes) no('no right')
        if (!entry.isOut) no('not_taken_out')
        write(act.key, entry, { isOut: false, state: 'draft', inUse: null, writers: new Set([...entry.writers, who.id]), given: new Set(), leaving: false })
        break
      }
      case 'area': case 'give':
        if (!who.writes) no('no right')
        for (const { key, revision } of act.keys) {
          const entry = this.opened(who, key, revision)
          if (entry.isOut) no('taken_out')
          if (act.do === 'area') { next.set(key, { ...entry, area: act.area }); continue }
          if (entry.content.owner === act.owner) no('same_owner')
          write(key, entry, this.over(entry, { ...entry.content, owner: act.owner }, who, []))
        }
        break
      case 'graph':
        this.draw(who, act.entries, next, write)
        break
      case 'people':
        this.peopleForFinal = act.people
        return false
      case 'back':
        this.goBack(who, act, write)
        break
    }
    // what waits beside an entry and says the same as it is nothing that somebody has to decide
    for (const [key, entry] of next) this.entries.set(key, { ...entry, beside: entry.beside.filter(({ content }) => !same(content, entry.content)) })
    const remember = (all: Map<string, Content[]>, key: string, content: Content) => { all.set(key, [...(all.get(key) ?? []), content]) }
    for (const [key, content] of refused) remember(this.refused, key, content)
    const now = this.texts()
    for (const [key, { content }] of now) if (next.has(key)) remember(this.counted, key, content)
    for (const [key, text] of now) text.needs = this.needs(key, true)
    const isNew = now.size !== before.size || [...now].some(([key, text]) => before.get(key) !== text)
    if (isNew) this.versions.push({ at: when, texts: now })
    return isNew
  }

  /** Somebody writes this over what is there. */
  private over(entry: Entry, content: Content, who: Somebody, others: readonly string[]): Partial<Entry> {
    const inUse = entry.state === 'approved' ? entry.content : entry.inUse
    // somebody wrote again what counts: no change waits any more
    if (inUse && same(inUse, content)) return { content, state: 'approved', inUse: null, writers: new Set(), hand: who.id, given: new Set() }
    return { content, state: 'draft', inUse, writers: new Set([...entry.writers, who.id, ...others]), hand: who.id, given: new Set() }
  }

  /** The first of `invoice-2`, `invoice-3` … that nobody has. */
  private free = (key: string, taken: (one: string) => boolean): string => { for (let n = 2; ; n++) if (!taken(`${key}-${n}`)) return `${key}-${n}` }

  /** What somebody drew (company-map-graph.md, "Changing the map"): all of it is saved, or nothing. */
  private draw(who: Somebody, drawn: readonly Drawn[], next: Map<string, Entry>, write: (key: string, entry: Entry, change: Partial<Entry>) => void): void {
    if (!who.writes) no('no right')
    const keys = new Set(drawn.map(({ key }) => key))
    const goes = new Set(drawn.flatMap((one) => (one.do === 'take_out' ? [one.key] : [])))
    const called = new Map<string, string>()
    for (const one of drawn) {
      if (one.do !== 'make') { if (this.opened(who, one.key, one.revision).isOut) no('taken_out'); continue }
      if (this.seesEntry(who, one.key) || this.seesText(who, one.key)) no('taken')
      if (this.entries.has(one.key)) called.set(one.key, this.free(one.key, (other) => this.entries.has(other) || keys.has(other) || [...called.values()].includes(other)))
    }
    // somebody else named it after this person had looked
    for (const [key, entry] of this.entries) if (!keys.has(key) && !entry.isOut && this.seesEntry(who, key) && namesIn(key, entry.content).some((name) => goes.has(name))) no('named')
    const added = new Set(drawn.flatMap((one) => (one.do === 'make' ? [called.get(one.key) ?? one.key] : [])))
    for (const one of drawn) {
      if (one.do === 'take_out') continue
      const key = called.get(one.key) ?? one.key
      const content = { ...withNames(one.key, one.content, called), id: key.split('/')[1] }
      const entry = one.do === 'change' ? this.entries.get(key)! : undefined
      if (entry && same(entry.content, content)) continue
      this.onlyOpen(who, key, content, entry?.content ?? null, added)
      if (namesIn(key, content).some((name) => goes.has(name))) no('goes out with the same save')
      if (entry) write(key, entry, this.over(entry, content, who, []))
      else next.set(key, started(content, who.id, who.id, null))
    }
    // what counts goes only when nothing that counts names it any more. What stays keeps what it names itself
    const stays = new Set<string>()
    for (let size = -1; size !== stays.size;) {
      size = stays.size
      for (const [key, { text }] of this.entries) if (text && this.seesText(who, key) && (!goes.has(key) || stays.has(key))) for (const name of namesIn(key, text.content)) if (goes.has(name)) stays.add(name)
    }
    for (const key of goes) {
      const entry = this.entries.get(key)!
      if (entry.state === 'draft' && !entry.inUse) this.out(entry, (change) => write(key, entry, change))
      else if (who.approves && !stays.has(key)) this.out(entry, (change) => write(key, entry, change))
      else if (!entry.leaving) write(key, entry, { leaving: true })
    }
  }

  /** The map as files (company-map-as-code.md): all of them come in, or nothing does. Nobody overwrites anybody, and what was decided before does not come again by itself. */
  private bringIn(who: Somebody, { files, again, asToken }: Extract<Act, { do: 'files' }>, next: Map<string, Entry>, write: (key: string, entry: Entry, change: Partial<Entry>) => void): void {
    if (!who.writes) no('no right')
    const counts = { ...NOTHING }
    // an id that is taken by something which they do not see: theirs is the one with a number behind it
    const called = new Map<string, string>()
    const sent = new Set(files.map(({ key }) => key))
    for (const { key } of files) {
      if (!this.entries.has(key) || this.seesEntry(who, key) || this.seesText(who, key)) continue
      const theirs = [...this.entries.keys()].sort().find((one) => one !== key && one.replace(/-\d+$/, '') === key && this.seesEntry(who, one) && !sent.has(one))
      // a table and a thing that a file brings do not have the same id, and neither do two tools of an agent
      const taken = (one: string) => [one, one.replace(/^\w+/, (kind) => TWINS[kind] ?? kind)].some((id) => this.entries.has(id) || sent.has(id) || [...called.values()].includes(id))
      called.set(key, theirs ?? this.free(key, taken))
    }
    const coming: Array<{ key: string; content: Content; area: string | null; entry: Entry | undefined }> = []
    const added = new Set(files.map(({ key }) => called.get(key) ?? key).filter((key) => !this.entries.has(key)))
    const moves: Array<[string, string]> = []
    for (const { key: name, content: said, area } of files) {
      const key = called.get(name) ?? name
      const content = { ...withNames(key, said, called), id: key.split('/')[1] }
      const entry = this.entries.get(key)
      if (!entry) { counts.new++; coming.push({ key, content, area, entry }); continue }
      if (!this.seesEntry(who, key)) {
        // they read what counts, and somebody writes something about it that is not for them
        if (!same(content, this.cut(who, entry.text!.content, true))) no('more')
        counts.same++
        continue
      }
      if (entry.isOut) { counts.out++; continue }
      const approved = entry.state === 'draft' ? entry.inUse : entry.content
      const known = [entry.content, ...(approved ? [approved] : [])]
      if (!this.isWhole(who, this.contentsOf(entry, false), false)) {
        if (!known.some((one) => same(content, this.cut(who, one, false)) || same(content, this.cut(who, one, true)))) no('more')
        counts.same++
        continue
      }
      if (!asToken && area !== null && area !== entry.area) moves.push([key, area])
      if (known.some((one) => same(content, one))) { counts.same++; continue }
      const among = (all: readonly Content[] | undefined) => all?.some((one) => same(one, content)) === true
      const becomes = among(entry.beside.map((one) => one.content)) ? 'waits' : among(this.counted.get(key)) ? 'older' : among(this.refused.get(key)) || among(entry.turnedDown) ? 'refused' : 'changed'
      counts[becomes]++
      if (becomes === 'changed' || (again && becomes !== 'waits')) coming.push({ key, content, area, entry })
    }
    for (const { key, content } of coming) {
      if (!who.all && [...ownSources(content), ...partsOf(content).map(({ source }) => source)].some((one) => !who.sources.includes(one))) no('no such source')
      if (namesIn(key, content).some((name) => !added.has(name) && (!this.seesEntry(who, name) || this.entries.get(name)!.isOut))) no('not_complete')
    }
    for (const { key, content, area, entry } of coming) {
      if (!entry) { next.set(key, started(content, who.id, null, area)); continue }
      const isDraft = entry.state === 'draft'
      if (isDraft && entry.hand === null) write(key, entry, { content, writers: new Set([...entry.writers, who.id]), given: new Set() })
      else if (asToken || (isDraft && entry.hand !== who.id)) write(key, entry, { beside: [...entry.beside, { content, by: who.id }] })
      else write(key, entry, this.over(entry, content, who, []))
    }
    for (const [key, area] of moves) next.set(key, { ...(next.get(key) ?? this.entries.get(key)!), area })
    counts.areas = moves.length
    counts.missing = [...this.entries].filter(([key, entry]) => !entry.isOut && (entry.state !== 'draft' || entry.inUse !== null) && this.seesEntry(who, key) && ![...sent].some((one) => (called.get(one) ?? one) === key)).length
    this.compared = counts
  }

  private out = ({ text, writers }: Entry, write: (change: Partial<Entry>) => void): void => write({ isOut: true, writers: new Set([...writers, ...(text?.writers ?? [])]), given: new Set(), leaving: false, text: null })

  /** Nobody writes about a source that they may not ask, or names an entry that they do not see. */
  private onlyOpen(who: Somebody, key: string, content: Content, before: Content | null, added: ReadonlySet<string> = new Set()): void {
    const all = (one: Content) => [...ownSources(one), ...this.parts(one, false).flatMap(({ needs }) => needs)]
    const sources = before ? all(before) : []
    if (!who.all && all(content).some((one) => !who.sources.includes(one) && !sources.includes(one))) no('no such source')
    const names = before ? namesIn(key, before) : []
    if (namesIn(key, content).some((name) => !names.includes(name) && !added.has(name) && !this.seesEntry(who, name))) no('no such entry')
  }

  /** The version that this person knows as the last one: the last in which something changed that they see. */
  goBack(who: Somebody, { to, seen, isOld = false, keys }: Extract<Act, { do: 'back' }>, write: (key: string, entry: Entry, change: Partial<Entry>) => void): void {
    if (!who.approves) no('no right')
    const then = this.versions.findLast(({ at: made }) => made <= to)
    if (!then) return no('nothing counted')
    if (isOld || (who.all && this.versions.at(-1)!.at !== seen)) no('changed')
    const now = this.texts()
    if (keys?.some((key) => !this.mayRead(who, then.texts.get(key)) && !this.mayRead(who, now.get(key)))) no('gone')
    const wasStopped = (old: Text | undefined, is: Text | undefined) => old?.state === 'approved' && is?.state === 'outdated' && !is.byProgram
    const others = [...new Set([...then.texts.keys(), ...now.keys()])].filter((key) => (keys === null || keys.includes(key)) && (!same(then.texts.get(key)?.content, now.get(key)?.content) || wasStopped(then.texts.get(key), now.get(key))))
    if (!who.all && others.some((key) => !this.seesEntry(who, key) || !this.isWhole(who, [then.texts.get(key)?.content ?? {}, now.get(key)?.content ?? {}, this.entries.get(key)!.content], true))) no('more')
    for (const key of others) {
      const old = then.texts.get(key)
      if (old?.state !== 'approved') continue
      if (old.writers.has(who.id)) no('you_wrote')
      if (new Set([...old.approvers, who.id]).size < this.needed(key)) no('more_people')
      // it would name one that counted then, counts no more, and was not chosen
      if (keys && namesIn(key, old.content).some((name) => !others.includes(name) && then.texts.has(name) && !now.has(name))) no('not_complete')
    }
    for (const key of others) {
      const [old, entry] = [then.texts.get(key), this.entries.get(key)!]
      const waits = entry.state === 'draft' && !entry.isOut
      if (!old) write(key, entry, { state: 'draft', inUse: null, writers: new Set([...entry.writers, ...now.get(key)!.writers]), given: new Set(), text: null })
      else {
        const isOwnText = waits && !same(entry.content, old.content)
        const isApproved = old.state === 'approved'
        const text: Text = isApproved ? { ...old, approvers: new Set([...old.approvers, who.id]) } : old
        write(key, entry, isOwnText
          ? { inUse: isApproved ? old.content : null, given: new Set(), text }
          : { content: old.content, state: old.state, isOut: false, inUse: null, writers: new Set(), given: new Set(), text })
      }
    }
  }
}
