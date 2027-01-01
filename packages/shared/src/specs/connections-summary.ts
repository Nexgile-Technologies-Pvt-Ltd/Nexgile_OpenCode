/**
 * What is connected to a page or a requirement, in one sentence (LNK-4): where it was decided, how many people wished it, what builds it
 * and what its tests say. The same words stand beside the map and at the top of the file that is made of it.
 *
 * It says only what the answer knows. A part that could not be read, or that is not for this person, is left out, never called missing.
 */

type Translate = (key: string, values?: Record<string, unknown>) => string

interface SummaryNode {
  ref: string
  kind: string
  hidden?: true
  key?: string | null
  title?: string
  state?: string | null
  fact?: { code: string } | null
  place?: { spec?: string }
}
/** The parts of an answer about connections (`Connections` of the platform client) that the sentence is made of. */
export interface SummaryOf {
  of: string
  nodes: readonly SummaryNode[]
  edges: ReadonlyArray<{ from: string; to: string; meaning: string }>
  groups: ReadonlyArray<{ kind: string; count: number; states: Readonly<Record<string, number>> }>
  missing: readonly string[]
  closed: readonly string[]
}

export interface SummaryWords {
  t: Translate
  locale: string
  /** A day in words: "12 December 2026". */
  day: (iso: string) => string
  /** Who reads the sentence: the person themselves, or anybody who is given the file they made. */
  isFile?: boolean
}

/** `Merge baskets` in the marks of a title; the number of a pull request without its sign. */
const numberOf = (key: string | null | undefined): string => (key ?? '').replace(/^[#!]/, '')

export function connectionsSummary(answer: SummaryOf, { t, locale, day, isFile = false }: SummaryWords): string {
  const byRef = new Map(answer.nodes.map((n) => [n.ref, n]))
  const start = byRef.get(answer.of)
  const reads = (...parts: string[]) => !parts.some((p) => answer.missing.includes(p) || answer.closed.includes(p))
  /** The things at the end of the links that mean this, each once. */
  const by = (meaning: string) => [...new Set(answer.edges.flatMap((e) => (e.meaning === meaning ? [e.to] : [])))].flatMap((ref) => byRef.get(ref) ?? [])
  const states = (kind: string) => answer.groups.find((g) => g.kind === kind)?.states ?? {}
  const count = (kind: string) => answer.groups.find((g) => g.kind === kind)?.count ?? 0
  const isPlace = start?.kind === 'criterion' || start?.kind === 'requirement'
  /** A page whose text is requirements: a test belongs to it, once anything does. */
  const hasRequirements = start?.kind === 'feature' || start?.kind === 'spec'

  const decided = (): string[] => {
    const sources = by('decided_in')
    const [one] = sources
    // a rule of a feature was read from its lines of code, which are named further on
    const isRead = start?.place?.spec === undefined && count('code') > 0
    if (!one) return isPlace && !isRead && reads('sources') ? [t('specs.connections.summary.noSource')] : []
    if (sources.length > 1) return [t('specs.connections.summary.sources', { count: sources.length })]
    if (one.hidden) return [t(isFile ? 'specs.connections.summary.hiddenFromMaker' : 'specs.connections.summary.hidden')]
    const said = one.fact?.code === 'said' ? (one.fact as { name?: string | null; at?: string }) : null
    if (said?.at) return [said.name ? t('specs.connections.summary.saidBy', { name: said.name, day: day(said.at) }) : t('specs.connections.summary.said', { day: day(said.at) })]
    return [t('specs.connections.summary.decidedIn', { name: named(one) })]
  }

  const wished = (): string[] => {
    const themes = by('asked_by').filter((n) => n.kind === 'theme')
    const [one] = themes
    if (!one) return []
    if (themes.length > 1) return [t('specs.connections.summary.themes', { count: themes.length })]
    const people = one.fact?.code === 'people' ? ((one.fact as { count?: number }).count ?? 0) : 0
    return [people > 0 ? t('specs.connections.summary.people', { count: people }) : t('specs.connections.summary.askedIn', { name: named(one) })]
  }

  /** The files that it is built in, by what is known of their lines. */
  const coded = (): string[] => {
    const files = count('code')
    if (files === 0) return []
    const { gone = 0, changed = 0, earlier = 0 } = states('code')
    const file = files === 1 ? answer.nodes.find((n) => n.kind === 'code' && !n.hidden) : undefined
    if (file) return [t(gone > 0 ? 'specs.connections.summary.codeGone' : changed > 0 ? 'specs.connections.summary.codeChanged' : earlier > 0 ? 'specs.connections.summary.codeEarlier' : 'specs.connections.summary.codeIn', { name: file.title ?? '' })]
    const there = files - gone - earlier
    return [
      ...(there > 0 ? [t('specs.connections.summary.codeInMany', { count: there })] : []),
      ...(changed > 0 ? [t('specs.connections.summary.codeChangedMany', { count: changed })] : []),
      ...(earlier > 0 ? [t('specs.connections.summary.codeEarlierMany', { count: earlier })] : []),
      ...(gone > 0 ? [t('specs.connections.summary.codeGoneMany', { count: gone })] : []),
    ]
  }

  const built = (): string[] => {
    const requests = answer.nodes.filter((n) => n.kind === 'pull_request' && !n.hidden)
    const { merged = 0, open = 0, draft = 0 } = states('pull_request')
    const going = open + draft
    const one = (inState: (state: string) => boolean) => numberOf(requests.find((n) => inState(n.state ?? ''))?.key)
    if (merged + going > 0) {
      return [
        // what is there already is not said away by what is being changed (QAL-2)
        ...(merged === 0 ? coded() : []),
        ...(merged === 0 ? [] : [merged === 1 ? t('specs.connections.summary.builtIn', { number: one((s) => s === 'merged') }) : t('specs.connections.summary.builtInMany', { count: merged })]),
        ...(going === 0 ? [] : [going === 1 ? t(merged === 0 ? 'specs.connections.summary.beingBuiltIn' : 'specs.connections.summary.stillOpen', { number: one((s) => s === 'open' || s === 'draft') }) : t('specs.connections.summary.openMany', { count: going })]),
      ]
    }
    const { done = 0, canceled = 0 } = states('work_item')
    const items = count('work_item') - canceled
    if (items > 0) {
      const item = answer.nodes.find((n) => n.kind === 'work_item' && !n.hidden && n.state !== 'canceled')
      const there = done < items ? coded() : []
      if (items > 1 || !item) return [...there, t('specs.connections.summary.items', { done, count: items })]
      return [...there, t(done > 0 ? 'specs.connections.summary.itemDone' : 'specs.connections.summary.itemOpen', { key: item.key ?? '' })]
    }
    const files = coded()
    if (files.length > 0) return files
    // the work is for the requirements of a spec; a rule of a feature is what is there already
    return isPlace && start?.place?.spec !== undefined && reads('work', 'code') ? [t('specs.connections.summary.notBuilt')] : []
  }

  const tested = (isAlone: boolean): string[] => {
    const all = count('test')
    if (all === 0) return (isPlace || (hasRequirements && !isAlone)) && reads('tests') ? [t('specs.connections.summary.noTest')] : []
    const { proved = 0, was_proved: before = 0, failed = 0, not_run: waiting = 0, draft = 0 } = states('test')
    // "its test" of a page would say that everything on it is proved; the others of its requirements may have none
    if (proved === all && !(hasRequirements && all === 1)) return [t('specs.connections.summary.allPassed', { count: all })]
    return [
      ...(failed > 0 ? [t('specs.connections.summary.failed', { count: failed })] : []),
      ...(proved > 0 ? [t('specs.connections.summary.passed', { count: proved })] : []),
      ...(before > 0 ? [t('specs.connections.summary.again', { count: before })] : []),
      ...(waiting > 0 ? [t('specs.connections.summary.waiting', { count: waiting })] : []),
      ...(draft > 0 ? [t('specs.connections.summary.drafts', { count: draft })] : []),
    ]
  }

  const others = [...decided(), ...wished(), ...built()]
  const parts = [...others, ...tested(others.length === 0)]
  if (parts.length === 0) return t('specs.connections.summary.nothing')
  const sentence = new Intl.ListFormat(locale, { type: 'unit', style: 'long' }).format(parts)
  const [first = ''] = sentence
  return t('specs.connections.summary.sentence', { words: first.toLocaleUpperCase(locale) + sentence.slice(first.length) })
}

const named = (node: SummaryNode): string => (node.kind === 'work_item' && node.key ? `${node.key} ${node.title ?? ''}`.trim() : (node.title ?? ''))
