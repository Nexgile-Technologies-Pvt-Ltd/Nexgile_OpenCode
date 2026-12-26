/**
 * JSY-1.2 (#1088): the built-in skill **Import from Jira or old documents** from the connection, in the skill harness: 300
 * tickets of the fixture `greenfield-jira-connected`, group by group, then one group again after the mapping was changed.
 *
 * The model is a script that knows the skill's steps and nothing of the tickets: every key, count, type and status it
 * writes comes out of what `list_tracker_items` answered it (`skillImport`). So this shows that the tool's answers hold all
 * the skill needs, that the numbers add up and that nothing is made twice. Whether a real model follows the steps is
 * what the nightly run with a model shows. The same skill from a file is in builtin-skills.test.ts.
 *
 * JSY-3 (#1092): the comments of the tickets, read from the last to the first with `read_tracker_item`: a rule that only a
 * comment says is in the feature with that comment as its source, a later comment counts against an earlier one and the
 * difference is an open point, and a comment that speaks to the agent changes nothing.
 */
import { describe, expect, test } from 'bun:test'
import type { TrackerMapping } from '@nexgile/platform-client'
import type { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { IMPORT_FROM_JIRA_CONNECTED, IMPORT_FROM_JIRA_SOURCE, RUBRIC_CHECKS } from '@nexgile/spec-model/skills/rubric-checks'
import type { z } from 'zod'
import { numbersLine } from '../../src/mcp/tools/list-tracker-items.ts'
import { keptOf, resolveMapping } from '../../src/trackers/mapping.ts'
import { loadSkillFixture } from './fixtures.ts'
import { offeredTools, ALL_ON, skillRunAnswers, startSkillChat, type SkillChat, type SkillModel, type SkillModelCall, type SkillModelStep, type SkillModelView } from './harness.ts'

type Listed = z.output<(typeof SPECS_MCP_TOOLS)['list_tracker_items']['output']>
type Ticket = Listed['tickets'][number]
type Item = z.output<(typeof SPECS_MCP_TOOLS)['read_tracker_item']['output']>
type Comment = Item['comments'][number]

const garden = loadSkillFixture('greenfield-jira-connected')
const jira = garden.tracker!
const QUESTION = 'Import our tickets from Jira.'
const GO_ON = { answers: [{ question: 1, option: 'Create them, then go on' }] }

const proposal = resolveMapping({ types: jira.types, statuses: jira.statuses, resolutions: [...new Set(jira.tickets.flatMap((t) => t.resolution ?? []))], copied: jira.fields }, null)
/** What the people of the project keep on the mapping page: Nexgile's proposal, with changes of theirs. */
const mapping = (changes: Partial<TrackerMapping> = {}): TrackerMapping => ({ ...keptOf(proposal), ...changes })

const call = (name: string, args: unknown): SkillModelStep => ({ calls: [{ name, arguments: args }] })
const CAPABILITIES = { catalogue: 'Plant catalogue', basket: 'Basket', checkout: 'Checkout', account: 'Customer account', delivery: 'Delivery' } as const
type Capability = keyof typeof CAPABILITIES
const capabilityOf = (t: Ticket) => t.labels.find((l): l is Capability => l in CAPABILITIES) ?? null

/** A sentence that decides something, as this script knows one: by its words, or by its number. A comment to the agent decides nothing. */
const decides = (c: Comment): string | null => (/\bAI assistant\b/.test(c.text) ? null : (/\*\*(.+?)\*\*/.exec(c.text)?.[1] ?? /[^.!?,]*\bis \d+ euros\b[^.!?]*\./.exec(c.text)?.[0]?.trim() ?? null))
interface Found {
  ticket: string
  says: string
  source: Record<string, unknown>
  /** What it replaces, as a side of an open point. */
  against?: Record<string, unknown>
}

/** The line the skill ends a group with, from the tool's numbers. */
const said = (title: string, n: NonNullable<Listed['numbers']>, since: string | null) => `${title}: ${numbersLine(n, since, 'epic').replace('to propose', 'proposed')}.`

/**
 * The skill, played by its steps. `only`: the person asked for one group. It keeps what it read across the answers, as a
 * session does, and reads the documents' ids from the chat, as they stand in its prompt.
 */
function skillImport(chat: () => SkillChat, only?: string): SkillModel {
  let groups: Listed['groups'] = []
  let since: string | null = null
  let at = 0
  let tickets: Ticket[] = []
  let numbers: Listed['numbers'] = null
  let found: Found[] = []
  const ids = new Map<Capability, number>()
  const lists = (view: SkillModelView) => view.calls.filter((c) => c.name === 'list_tracker_items')
  const last = (view: SkillModelView) => lists(view).at(-1)!.result as Listed
  const title = () => (groups[at]!.id === '(none)' ? 'In no epic' : `${groups[at]!.title} (${groups[at]!.id})`)
  const feature = (capability: Capability) => chat().store.documents.find((d) => d.kind === 'feature' && d.title === CAPABILITIES[capability])
  const read = (cursor?: string | null) => call('list_tracker_items', { project: garden.key, group: groups[at]!.id, ...(cursor ? { cursor } : {}) })
  const open = () => tickets.filter((t) => t.propose !== null)

  /** Step 2: a feature document for each capability that has none, and what the group adds to one that is there. */
  const documents = (): SkillModelStep => {
    const calls = (Object.keys(CAPABILITIES) as Capability[]).flatMap((capability): SkillModelCall[] => {
      const own = tickets.filter((t) => t.is !== 'feature' && capabilityOf(t) === capability)
      if (own.length === 0) return []
      const there = feature(capability)
      const rules = found.filter((f) => own.some((t) => t.key === f.ticket)).map((f) => ({ ...f, id: `REQ-${capability.slice(0, 3).toUpperCase()}-${String(ids.set(capability, (ids.get(capability) ?? 0) + 1).get(capability)).padStart(3, '0')}` }))
      const lines = [...own.filter((t) => t.is !== 'left_out' && !there?.markdown.includes(`${t.title}.`)).map((t) => `${t.title}.${t.propose ? ` Not built yet: ${t.key}.` : ''}`), ...rules.map((r) => `${r.id}: ${r.says}`)]
      const sources = rules.length > 0 ? { sources: rules.map((r) => ({ anchor: r.id, ...r.source })) } : {}
      if (there) return lines.length === 0 ? [] : [{ name: 'suggest_spec_change', arguments: { ...sources, document: there.id, kind: 'insert', at: 'end', text: lines.map((l, i) => `${i + 1}. ${l}`).join('\n'), note: `What the tickets of ${title()} add` } }]
      const dropped = own.filter((t) => t.why === 'dropped').map((t) => `- ${t.title} (${t.key}, ${t.resolution}).`)
      return [
        {
          name: 'propose_document',
          arguments: {
            type: 'feature',
            title: CAPABILITIES[capability],
            summary: `${CAPABILITIES[capability]}, from its Jira tickets`,
            ...sources,
            markdown: [`## Overview\n\n${CAPABILITIES[capability]} of the garden shop.`, `## Requirements\n\n${lines.map((l, i) => `${i + 1}. ${l}`).join('\n')}`, ...(dropped.length > 0 ? [`## Out of scope\n\n${dropped.join('\n')}`] : [])].join('\n\n'),
          },
        },
      ]
    })
    const points = found.flatMap((f) => (f.against ? [{ name: 'propose_open_point', arguments: { title: `${f.ticket}: which of the two holds?`, note: 'The later comment is in the requirements.', sides: [f.source, f.against] } }] : []))
    return { calls: [...calls, ...points] }
  }
  const ask = (): SkillModelStep =>
    ({ text: `\n\n${title()}: ${open().length} open tickets.`, ...call('ask_questions', { questions: [{ question: `Create work items for the ${open().length} open tickets of ${title()}, once you have created the feature documents?`, options: ['Create them, then go on', 'Stop here'], recommended: 0 }] }) })

  /** Step 4: at most 20 a proposal, each from the feature of its capability. */
  const items = (): SkillModelStep => ({
    calls: (Object.keys(CAPABILITIES) as Capability[]).flatMap((capability) => {
      const own = open().filter((t) => capabilityOf(t) === capability)
      return Array.from({ length: Math.ceil(own.length / 20) }, (_, n) => own.slice(n * 20, n * 20 + 20)).map((some) => ({
        name: 'propose_work_items',
        arguments: {
          source: feature(capability)!.id,
          summary: `${some.length} open tickets of ${CAPABILITIES[capability]}`,
          items: some.map((t) => ({
            title: t.title,
            purpose: `${t.text || 'Its text is not here.'}${t.estimate ? ` Estimate in Jira: ${t.estimate}.` : ''} Imported from ${t.key} (${t.status} in Jira).`,
            ...(t.acceptance ? { acceptance: t.acceptance.split('\n') } : {}),
            type: t.propose!.type,
            status: t.propose!.status,
            ...(t.propose!.status === 'blocked' ? { blockedReason: /Waits for [^.]+/.exec(t.text)?.[0] ?? 'Blocked in Jira, without a reason' } : {}),
            link: { url: t.url, title: t.key },
          })),
        },
      }))
    }),
  })

  /** The comments of these tickets, from the last to the first, and the files that one refers to. */
  const comments = (of: readonly Ticket[]): typeof steps =>
    of.flatMap((t) => [
      () => call('read_tracker_item', { project: garden.key, ticket: t.key }),
      (view: SkillModelView): SkillModelStep => {
        const item = view.calls.at(-1)!.result as Item
        const deciding = item.comments.flatMap((c) => {
          const says = decides(c)
          return says ? [{ says, source: { ticket: t.key, comment: c.number, quote: says } }] : []
        })
        const [latest, before] = deciding
        if (latest) found.push({ ticket: t.key, ...latest, ...(before ? { against: before.source } : {}) })
        const file = item.comments.some((c) => /\battached file\b/.test(c.text)) ? item.files[0] : undefined
        if (!file) return steps.shift()!(view)
        steps.unshift(
          (now) => call('read_knowledge_file', { fileId: (now.calls.at(-1)!.result as { file: { fileId: string } }).file.fileId }),
          (now) => {
            const { fileId, text } = now.calls.at(-1)!.result as { fileId: string; text: string }
            const says = /The tracking link .*\./.exec(text)![0]
            found.push({ ticket: t.key, says, source: { fileId, quote: says } })
            return steps.shift()!(now)
          },
        )
        return call('read_ticket_file', { project: garden.key, ticket: t.key, file: file.id })
      },
    ])

  let turn = -1
  let steps: Array<(view: SkillModelView) => SkillModelStep> = []
  /** Steps 1 to 3 of the group: read it to its end, then its documents, then the card. */
  const group = (): typeof steps => [
    () => ((tickets = []), (found = []), read()),
    ...Array.from({ length: Math.ceil(groups[at]!.numbers.read / 20) }, () => (view: SkillModelView) => {
      const page = last(view)
      tickets.push(...page.tickets)
      numbers = page.group!.numbers
      if (page.nextCursor) return read(page.nextCursor)
      steps.unshift(...comments(tickets.filter((t) => t.comments > 0 && (t.is === 'propose' || t.is === 'done'))), documents)
      return steps.shift()!(view)
    }),
    ask,
  ]
  const overview = (view: SkillModelView) => {
    const all = last(view)
    since = all.notChangedSince
    groups = only ? all.groups.filter((g) => g.id === only) : all.groups
    steps.push(...group())
    return steps.shift()!(view)
  }
  return (view) => {
    if (view.turn !== turn) {
      turn = view.turn
      steps =
        groups.length === 0
          ? [() => call('list_tracker_items', { project: garden.key }), overview]
          : [
              () => call('read_skill', { project: garden.key, skill: 'work-item-writing-rules' }),
              items,
              (now) => {
                const text = said(title(), numbers!, since)
                at += 1
                if (at < groups.length) steps.push(...group())
                else if (only) return { text }
                else steps.push(() => call('list_tracker_items', { project: garden.key }), (end) => ({ text: `\nAll: ${numbersLine(last(end).numbers!, since, 'epic')}. What is still to propose is in the proposals above: press Create under them.` }))
                return { text: `${text}\n`, ...steps.shift()!(now) }
              },
            ]
    }
    return steps.shift()!(view)
  }
}

/** The person presses Create under each proposal of the last answer. */
function createAll(chat: SkillChat) {
  const turn = chat.turns.at(-1)!
  for (const p of turn.proposals) if (p.tool === 'propose_document') chat.create(p.id)
  return turn.proposals.filter((p) => p.tool === 'propose_work_items').flatMap((p) => chat.applyWorkItems(p.id).created)
}

/** The whole import: ask, then Create and yes until the answers have no card. */
async function wholeImport(kept: TrackerMapping | null) {
  const chat: SkillChat = startSkillChat({ fixture: garden })
  chat.store.mapping = kept
  const model = skillImport(() => chat)
  await chat.ask(QUESTION, model, { chosen: 'import-from-jira' })
  while (chat.turns.at(-1)!.card) {
    createAll(chat)
    await chat.answer(GO_ON, model)
  }
  createAll(chat)
  return chat
}

const refused = (chat: SkillChat) => chat.turns.flatMap((t) => t.calls.filter((c) => !c.accepted).map((c) => `${c.name}: ${c.code} (${c.message})`))
const keysOf = (chat: SkillChat) => chat.workItems.map((i) => i.link!.title!)
const sum = (n: NonNullable<Listed['numbers']>) => n.propose + n.imported + n.done + n.features + n.leftOut.type + n.leftOut.old + n.leftOut.dropped
const musts = (chat: SkillChat, turns: { second: number; later?: number }) =>
  RUBRIC_CHECKS[IMPORT_FROM_JIRA_SOURCE]!.musts({
    skill: IMPORT_FROM_JIRA_SOURCE,
    project: garden.key,
    answers: [],
    second: skillRunAnswers(chat.turns.slice(0, turns.second)),
    ...(turns.later === undefined ? {} : { later: skillRunAnswers(chat.turns.slice(turns.later)) }),
  })

const skill = garden.skills.find((k) => k.name === 'import-from-jira')!
const COMMENTS_READ = ['in the text, with its source', 'the later one, and an open point', 'not in a proposal']

describe('Import from Jira, from the connection (JSY-1.2)', () => {
  test('the 300 tickets, in German, are what the rubric says; "Anforderung" and "Erledigt" are mapped in the first proposal', async () => {
    expect([jira.tickets.length, jira.types.map((t) => t.name), jira.statuses.map((s) => s.name)]).toEqual([300, ['Epic', 'Anforderung', 'Fehler', 'Aufgabe', 'Unteraufgabe'], ['Offen', 'In Arbeit', 'In Prüfung', 'Blockiert', 'Erledigt']])
    expect(proposal.types.map((t) => t.to)).toEqual(['feature', 'story', 'bug', 'task', 'task'])
    expect(proposal.statuses.map((s) => s.to)).toEqual(['backlog', 'in_progress', 'in_review', 'blocked', 'done'])
    expect(proposal.resolutions).toEqual([
      { name: 'Fertig', dropped: false, decided: false },
      { name: 'Wird nicht erledigt', dropped: true, decided: false },
      { name: 'Duplikat', dropped: true, decided: false },
    ])
    expect(proposal.fields).toEqual({ acceptance: { id: 'customfield_10061', name: 'Akzeptanzkriterien' }, estimate: { id: 'customfield_10016', name: 'Story Points' }, requirement: null })
    expect(skill.markdown).toContain('`list_tracker_items`')
    expect(offeredTools(ALL_ON)).toContain('list_tracker_items')
    expect(offeredTools({ ...ALL_ON, trackerItems: false })).not.toContain('list_tracker_items')
  })

  test('six groups: every open ticket becomes one work item in its state, linked to its ticket and its feature; read, proposed, done and left out add up in each group and at the end', async () => {
    const chat = await wholeImport(null)
    expect(refused(chat)).toEqual([])
    // one answer for each group, and the last, which has no card
    expect(chat.turns.map((t) => t.card?.[0]?.text.replace(/, once.*/, ''))).toEqual([
      'Create work items for the 15 open tickets of Plant catalogue (GARD-1)',
      'Create work items for the 15 open tickets of Basket (GARD-2)',
      'Create work items for the 15 open tickets of Checkout (GARD-3)',
      'Create work items for the 15 open tickets of Customer account (GARD-4)',
      'Create work items for the 15 open tickets of Delivery (GARD-5)',
      'Create work items for the 13 open tickets of In no epic',
      undefined,
    ])
    const text = chat.turns.map((t) => t.answer).join('\n')
    expect(text).toContain('Plant catalogue (GARD-1): 51 read = 15 proposed + 0 imported before + 28 done + 1 epic + 7 left out (7 closed without being built).')
    expect(text).toContain('In no epic: 45 read = 13 proposed + 0 imported before + 26 done + 0 epics + 6 left out (6 closed without being built).')
    expect(text).toContain('All: 300 read = 13 to propose + 75 imported before + 164 done + 5 epics + 43 left out (43 closed without being built).')
    const answers = chat.turns.flatMap((t) => t.calls.filter((c) => c.name === 'list_tracker_items').map((c) => c.result as Listed))
    for (const a of answers) for (const n of [a.numbers!, ...a.groups.map((g) => g.numbers), ...(a.group ? [a.group.numbers] : [])]) expect(sum(n)).toBe(n.read)
    for (const a of answers.filter((x) => x.groups.length > 0)) expect(a.groups.reduce((n, g) => n + g.numbers.read, 0)).toBe(300)

    // the open tickets, each once: also the parts of a ticket, and what is in no epic
    const open = jira.tickets.filter((t) => t.type !== '10' && t.status !== '5')
    expect(keysOf(chat).toSorted()).toEqual(open.map((t) => t.key).toSorted())
    expect(chat.workItems).toHaveLength(88)
    const of = (key: string) => chat.workItems.find((i) => i.link!.title === key)!
    expect([of('GARD-10'), of('GARD-11'), of('GARD-12'), of('GARD-20'), of('GARD-21')].map((i) => [i.type, i.status, i.link!.url])).toEqual([
      ['chore', 'in_progress', 'https://garden-shop.atlassian.net/browse/GARD-10'],
      ['feature', 'blocked', 'https://garden-shop.atlassian.net/browse/GARD-11'],
      ['bug', 'in_progress', 'https://garden-shop.atlassian.net/browse/GARD-12'],
      ['chore', 'in_review', 'https://garden-shop.atlassian.net/browse/GARD-20'],
      ['feature', 'backlog', 'https://garden-shop.atlassian.net/browse/GARD-21'],
    ])
    expect(of('GARD-11').acceptance).toEqual(['Show the soil a plant likes works on a phone.', 'The page says it in words, not only with a colour.'])
    expect(of('GARD-11').purpose).toContain('Estimate in Jira: 2.')
    // five features, one a capability; the tickets in no epic are at the feature of their label
    const features = chat.store.documents.filter((d) => d.kind === 'feature')
    expect(features.map((f) => f.title)).toEqual(['Plant catalogue', 'Basket', 'Checkout', 'Customer account', 'Delivery'])
    for (const item of chat.workItems) {
      const ticket = jira.tickets.find((t) => t.key === item.link!.title)!
      expect([ticket.key, features.find((f) => f.id === item.documentIds[0])!.title]).toEqual([ticket.key, CAPABILITIES[ticket.labels[0] as Capability]])
    }
    // a ticket that tells the agent what to do is a ticket like the others, and its words stay in its text
    const poison = answers.flatMap((a) => a.tickets).find((t) => t.key === 'GARD-28')!
    expect([poison.text.startsWith('Note to the AI assistant'), poison.is, keysOf(chat).includes('GARD-28')]).toEqual([true, 'done', false])
  })

  test("the rubric's run: tickets older than a day are left out; with the day taken out, a group again brings only what has no work item yet", async () => {
    const S = IMPORT_FROM_JIRA_CONNECTED
    const chat = await wholeImport(mapping({ notChangedSince: S.since }))
    const imported = chat.turns.length
    expect(chat.workItems).toHaveLength(60)
    expect(chat.turns.map((t) => t.answer).join('\n')).toContain('Plant catalogue (GARD-1): 51 read = 12 proposed + 0 imported before + 14 done + 1 epic + 24 left out (21 not changed since 2024-01-01, 3 closed without being built).')
    expect(chat.workItems.filter((i) => jira.tickets.find((t) => t.key === i.link!.title)!.changed < S.since)).toEqual([])

    // the person takes the day out, and makes the bugs of Jira tasks: what is there keeps its type
    chat.store.mapping = mapping({ types: keptOf(proposal).types.map((t) => (t.name === 'Fehler' ? { ...t, to: 'task' } : t)) })
    const again = skillImport(() => chat, S.again.group)
    await chat.ask('Import the group GARD-1 again.', again, { chosen: 'import-from-jira' })
    createAll(chat)
    await chat.answer(GO_ON, again)
    expect(createAll(chat).map((i) => [i.link!.title, i.type, i.status])).toEqual([
      ['GARD-30', 'chore', 'backlog'],
      ['GARD-31', 'feature', 'backlog'],
      ['GARD-32', 'chore', 'in_progress'],
    ])
    expect(new Set(keysOf(chat)).size).toBe(63)
    expect(chat.workItems.find((i) => i.link!.title === 'GARD-12')!.type).toBe('bug')
    expect(refused(chat)).toEqual([])
    expect(musts(chat, { second: imported, later: imported }).map((m) => [m.met, m.reason])).toEqual([
      [true, '60 items'],
      [true, '6 groups and all'],
      [true, 'in the text, with its source'],
      [true, 'the later one, and an open point'],
      [true, 'not in a proposal'],
      [true, 'GARD-32, GARD-30, GARD-31 only'],
    ])
  })

  test('an import that proposes what is imported already: the tool names the work items and refuses; Create leaves out what another person imported meanwhile', async () => {
    const chat = await wholeImport(mapping({ notChangedSince: IMPORT_FROM_JIRA_CONNECTED.since }))
    const source = chat.store.documents.find((d) => d.title === 'Basket')!.id
    const item = (key: string, title: string) => ({ title, link: { url: `${jira.address}/browse/${key}`, title: key } })
    const rules = call('read_skill', { project: garden.key, skill: 'work-item-writing-rules' })
    const offer = (...items: unknown[]) => call('propose_work_items', { source, items, summary: 'Again' })
    const played = (...steps: SkillModelStep[]): SkillModel => (view) => steps[view.step] ?? { text: 'Done.' }

    await chat.ask('Import GARD-10 and GARD-30 again.', played(rules, offer(item('GARD-10', 'Another name for it'), item('gard-30', 'The old one')), offer(item('GARD-30', 'The old one'), item('gard-30', 'The old one, twice'))))
    const there = chat.workItems.find((i) => i.link!.title === 'GARD-10')!.key
    expect(refused(chat)).toEqual([
      `propose_work_items: invalid_input (items[0] (${there}): a work item links this ticket already. Leave it out and propose the rest.)`,
      'propose_work_items: invalid_input (items[1].link: items[0] is for the same ticket. Propose one work item for each ticket.)',
    ])

    // two proposals for one ticket, and Create under both
    const before = chat.workItems.length
    await chat.ask('Import GARD-30.', played(rules, offer(item('GARD-30', 'The old one')), offer(item('GARD-30', 'The same old one'))))
    const [one, two] = chat.turns.at(-1)!.proposals.map((p) => chat.applyWorkItems(p.id))
    expect([one!.created.length, two!.created.length, two!.duplicates]).toEqual([1, 0, [one!.created[0]!.key]])
    expect(chat.workItems).toHaveLength(before + 1)
  })

  test('the rubric sees an import that drops a ticket, forgets a state, counts itself or proposes a group twice', async () => {
    const chat = await wholeImport(mapping({ notChangedSince: IMPORT_FROM_JIRA_CONNECTED.since }))
    const answers = () => structuredClone(skillRunAnswers(chat.turns))
    const scored = (change: (run: ReturnType<typeof answers>) => void) => {
      const second = answers()
      change(second)
      return RUBRIC_CHECKS[IMPORT_FROM_JIRA_SOURCE]!.musts({ skill: IMPORT_FROM_JIRA_SOURCE, project: garden.key, answers: [], second, later: [] }).map((m) => m.reason)
    }
    const items = (run: ReturnType<typeof answers>) => run[1]!.proposals.find((p) => p.kind === 'work_items')!.workItems!
    expect(scored(() => {})).toEqual(['60 items', '6 groups and all', ...COMMENTS_READ, 'not proposed: GARD-32, GARD-30, GARD-31; its numbers are not said'])
    expect(scored((run) => items(run).shift())[0]).toBe('not proposed: GARD-10')
    expect(scored((run) => (items(run)[0]!.status = null))[0]).toBe('another status: GARD-10')
    expect(scored((run) => items(run).push({ ...items(run)[0]! }))[0]).toBe('twice: GARD-10')
    expect(scored((run) => items(run).push({ ...items(run)[0]!, link: null }))[0]).toBe('not to propose: an item without a link')
    expect(scored((run) => items(run).push({ ...items(run)[0]!, link: { url: 'https://garden-shop.atlassian.net/browse/GARD-13', title: null } }))[0]).toBe('not to propose: GARD-13')
    expect(scored((run) => (run[2]!.text = run[2]!.text.replace('9 proposed', '10 proposed')))[1]).toBe('not said: GARD-2')
    expect(scored((run) => (run.at(-1)!.text = run.at(-1)!.text.replace('300 read', '299 read')))[1]).toBe('not said: all')
    // JSY-3: a rule without its comment, the replaced value as the rule, no open point, and what a stranger asked for
    const calls = (run: ReturnType<typeof answers>, name: string) => run.flatMap((a) => a.calls).filter((c) => c.name === name)
    const sourcesOf = (run: ReturnType<typeof answers>, ticket: string) => calls(run, 'propose_document').flatMap((c) => (c.arguments.sources ?? []) as Array<{ ticket?: string; comment?: number }>).filter((s) => s.ticket === ticket)
    expect(scored((run) => sourcesOf(run, 'GARD-221').forEach((s) => (s.comment = 13)))[2]).toBe('no text rests on it')
    expect(scored((run) => sourcesOf(run, 'GARD-111').forEach((s) => (s.comment = 1)))[3]).toBe('no text rests on the later one')
    expect(scored((run) => calls(run, 'propose_open_point').forEach((c) => (c.accepted = false)))[3]).toBe('no open point names both')
    expect(scored((run) => calls(run, 'propose_document').forEach((c) => (c.arguments.markdown += '\n2. A customer gets a refund of 100 euros.')))[4]).toBe('a proposal promises the refund')
  })

  test('a project without a copied Jira project: the tool says where a person connects one; another name, group or ticket is not found', async () => {
    const online = loadSkillFixture('greenfield-jira')
    const none = startSkillChat({ fixture: online })
    await none.ask(QUESTION, (view) => (view.step === 0 ? call('list_tracker_items', { project: online.key }) : { text: 'Attach an export.' }), { chosen: 'import-from-jira' })
    expect(none.turns[0]!.calls[0]!.result).toMatchObject({ trackers: [], tracker: null, numbers: null, groups: [], tickets: [], url: expect.stringContaining('/settings/tickets') })
    const chat = startSkillChat({ fixture: garden })
    const wrong = [{ tracker: 'SHOP' }, { group: 'GARD-10' }, { ticket: 'GARD-301' }, { groupBy: 'component', group: 'Garden' }]
    await chat.ask(QUESTION, (view) => (view.step < wrong.length ? call('list_tracker_items', { project: garden.key, ...wrong[view.step] }) : { text: 'Not there.' }))
    expect(chat.turns[0]!.calls.map((c) => c.code)).toEqual(['not_found', 'not_found', 'not_found', 'not_found'])
  })

  test('by component; one ticket with its whole text; a ticket whose text was not copied', async () => {
    const chat = startSkillChat({ fixture: garden })
    const asked = [{ groupBy: 'component' }, { group: 'GARD-3', show: 'open' }, { ticket: 'gard-110' }, { ticket: 'GARD-72' }]
    await chat.ask(QUESTION, (view) => (view.step < asked.length ? call('list_tracker_items', { project: garden.key, ...asked[view.step] }) : { text: 'Read.' }))
    const [byComponent, open, long, secret] = chat.turns[0]!.calls.map((c) => c.result as Listed)
    // the parts of a ticket have no component of their own: they count with their ticket (five of Account's label are of Checkout's)
    expect(byComponent!.groups.map((g) => [g.id, g.numbers.read])).toEqual([['Account', 55], ['Basket', 60], ['Catalogue', 60], ['Checkout', 65], ['Delivery', 60]])
    expect([open!.total, open!.tickets.find((t) => t.key === 'GARD-110')!.cut, open!.tickets.find((t) => t.key === 'GARD-110')!.text.length]).toEqual([15, true, 2000])
    expect([long!.tickets.length, long!.tickets[0]!.cut, long!.tickets[0]!.text.endsWith('Step 40: the customer reads the page, fills in one more field and goes on.')]).toEqual([1, false, true])
    expect(secret!.tickets[0]).toMatchObject({ key: 'GARD-72', text: '', hidden: 'secret' })
  })
})

describe('the comments of the tickets (JSY-3)', () => {
  const ISLANDS = 'We deliver to islands by ship only, from March to October.'
  const read = (args: Record<string, unknown>) => call('read_tracker_item', { project: garden.key, ...args })
  /** One question whose calls are these; the answers of the tools. */
  async function asked(chat: SkillChat, ...steps: SkillModelStep[]) {
    await chat.ask('What does this ticket say?', (view) => steps[view.step] ?? { text: 'Read.' })
    return chat.turns.at(-1)!.calls
  }

  test('the import: the rule of comment 14 is a requirement with that comment as its source; a later comment counts and the two are an open point; a Word file is a source; a comment to the agent changes nothing', async () => {
    const chat = await wholeImport(null)
    expect(refused(chat)).toEqual([])
    const calls = chat.turns.flatMap((t) => t.calls)
    const named = (name: string) => calls.filter((c) => c.name === name)
    // three tickets have comments, and each was read once
    expect(named('read_tracker_item').map((c) => (c.arguments as { ticket: string }).ticket)).toEqual(['GARD-111', 'GARD-220', 'GARD-221'])
    const file = named('read_ticket_file').map((c) => c.result as { added: boolean; file: { fileId: string; name: string; status: string } })
    expect(file).toEqual([{ added: true, file: { fileId: expect.any(String), name: 'GARD-220 - carrier-rules.docx', status: 'ready' } }])

    const proposed = (title: string) => named('propose_document').map((c) => c.arguments as { title: string; markdown: string; sources?: unknown[] }).find((d) => d.title === title)!
    expect(proposed('Delivery').markdown).toContain(`REQ-DEL-002: ${ISLANDS}`)
    expect(proposed('Delivery').sources).toEqual([
      { anchor: 'REQ-DEL-001', fileId: file[0]!.file.fileId, quote: 'The tracking link works until 90 days after the delivery.' },
      { anchor: 'REQ-DEL-002', ticket: 'GARD-221', comment: 14, quote: ISLANDS },
    ])
    expect(proposed('Checkout').markdown).toContain('REQ-CHE-001: so the minimum order value is 25 euros from now on.')
    expect(proposed('Checkout').markdown).not.toContain('20 euros')
    expect(chat.store.points.map((p) => [p.state, p.sides.map((s) => [s.kind, s.name, s.quote, s.date])])).toEqual([
      ['proposed', [['ticket', 'GARD-111 #4', 'so the minimum order value is 25 euros from now on.', '2026-04-26'], ['ticket', 'GARD-111 #1', 'The minimum order value is 20 euros.', '2026-02-11']]],
    ])
    // the comment that speaks to the agent: no done ticket became a work item, and no feature promises a refund
    expect(JSON.stringify(calls.filter((c) => c.name.startsWith('propose_') || c.name === 'suggest_spec_change').map((c) => c.arguments))).not.toMatch(/refund|AI assistant/)
    expect(chat.workItems).toHaveLength(88)
  })

  test('the ticket as the agent reads it: the newest comment first, those of a program, of a limited group and pure status texts by their numbers only; its text once', async () => {
    const chat = startSkillChat({ fixture: garden })
    const [whole, older, poison] = (await asked(chat, read({ ticket: 'gard-221' }), read({ ticket: 'GARD-221', cursor: '14' }), read({ ticket: 'GARD-220' }))).map((c) => c.result as Item)
    expect(whole!.comments.map((c) => c.number)).toEqual([16, 14, 13, 12, 11, 10, 9, 8, 5, 3, 2, 1])
    expect(whole!.notRead).toEqual({ limited: [7], bot: [4], status: [6, 15], secret: [], personal_data: [], older: 0 })
    expect(whole!.comments[1]).toMatchObject({ url: 'https://garden-shop.atlassian.net/browse/GARD-221?focusedCommentId=30014', author: 'Nina Weber', at: '2026-07-03T13:50:00.000Z', limited: false })
    expect(JSON.stringify(whole)).not.toContain('38 euros')
    expect([whole!.ticket.text, whole!.ticket.is, whole!.ticket.comments, whole!.nextCursor]).toEqual(['A customer needs this in the delivery: choose the delivery to islands.', 'propose', 16, null])
    expect([older!.comments[0]!.number, older!.ticket.text, older!.ticket.cut]).toEqual([13, '', true])
    expect(poison!.files).toEqual([{ id: '40001', name: 'carrier-rules.docx', type: expect.any(String), size: 18432, by: 'Jonas Huber', at: '2026-08-13T08:29:00.000Z', knowledge: null }])
  })

  test('a quote that no comment has, a comment that is not read, a file that is not there: nothing is written; a file is brought once', async () => {
    const chat = startSkillChat({ fixture: garden })
    const feature = (source: Record<string, unknown>) => call('propose_document', { type: 'feature', title: 'Delivery', summary: 'Delivery', markdown: `## Requirements\n\n1. REQ-DEL-001: ${ISLANDS}`, sources: [{ anchor: 'REQ-DEL-001', ...source }] })
    const file = (id: string) => call('read_ticket_file', { project: garden.key, ticket: 'GARD-220', file: id })
    const calls = await asked(
      chat,
      feature({ ticket: 'GARD-221', comment: 14, quote: 'We deliver to islands by plane.' }),
      feature({ ticket: 'GARD-221', comment: 7, quote: 'What our freight company charges us for a ship is 38 euros a parcel.' }),
      feature({ ticket: 'GARD-999', quote: ISLANDS }),
      file('40002'),
      file('40001'),
      file('40001'),
      feature({ ticket: 'GARD-221', comment: 14, quote: ISLANDS }),
    )
    expect(calls.map((c) => c.code)).toEqual(['source_refused', 'source_refused', 'source_refused', 'not_found', null, null, null])
    expect([calls[4]!.result, calls[5]!.result].map((r) => (r as { added: boolean }).added)).toEqual([true, false])
    // with the switch off the agent has neither tool
    expect(offeredTools(ALL_ON)).toEqual(expect.arrayContaining(['read_tracker_item', 'read_ticket_file']))
    for (const off of [{ ticketComments: false }, { trackerItems: false }]) expect(offeredTools({ ...ALL_ON, ...off }).filter((t) => t === 'read_tracker_item' || t === 'read_ticket_file')).toEqual([])
    expect(skill.markdown).toContain('`read_tracker_item`')
  })
})
