/**
 * RPO-5.2: **Reverse engineering** over twelve repositories with a scripted model (`services.ts`): the scope by
 * repository, each repository opened before it is written about, the other end of each call found by the search over all
 * of them, and one overview with every link between the services and its evidence.
 */
import { describe, expect, test } from 'bun:test'
import { WORKFLOW_STATE_LIMITS } from '@nexgile/platform-client/schemas/specs-workflows'
import { BUILTIN_SKILLS } from '@nexgile/spec-model/skills/builtin'
import { designCodeLinks, serviceLinksProblem, type ServiceLink } from '@nexgile/spec-model/skills/rubric-checks'
import { linkableFilesOf, type SkillFixture } from './fixtures.ts'
import { refusedCalls, scriptedSkillModel, startSkillChat, type SkillChat, type SkillModelCall, type SkillModelView, type SkillScriptStep } from './harness.ts'
import { evidenceFor, featureMarkdown } from './reverse-engineering.ts'
import { callsOfService, SERVICE_FEATURES, SERVICE_LINKS, servicesFixture } from './services.ts'

const twelve = servicesFixture()
const REPOSITORIES = SERVICE_FEATURES.map((f) => f.repository)
const MAIN = REPOSITORIES.slice(0, 5)
const PER_ANSWER = 5

type Feature = (typeof SERVICE_FEATURES)[number]
interface Link {
  from: string
  to?: string
  what: string
}

const call = (name: string, args: Record<string, unknown>): SkillModelCall => ({ name, arguments: args })
const save = (state: Record<string, unknown>) => call('set_workflow_state', { project: 'SHP', workflow: 'reverse_engineering', state })
const repositoryOf = (place: string) => place.slice(0, place.indexOf('//'))

const scope = {
  areas: SERVICE_FEATURES.map((f) => ({ name: f.title, repository: f.repository, files: 3 })),
  covered: [],
  leftOut: [{ name: 'Read me files', paths: REPOSITORIES.map((r) => `${r}//README.md`) }],
  budgetUsd: 2,
  confirmed: true,
}
const tree = (written: number) => SERVICE_FEATURES.map((f, i) => ({ name: f.name, paths: f.paths, ...(i < written ? { step: 'done', featureDocument: f.name, designDocument: `${f.name}-design` } : { step: 'feature_document' }) }))
const stateOf = (step: string, written: number, more: Record<string, unknown> = {}) => ({ step, mode: 'autonomous', scope, features: tree(written), featureTreeConfirmed: true, ...more })

const proposalsOf = (f: Feature): SkillModelCall[] => [
  call('propose_document', { type: 'feature', title: f.title, name: f.name, markdown: featureMarkdown(f), evidence: evidenceFor(twelve, f, f.repository), summary: `What ${f.title} does, from its code` }),
  call('propose_document', { type: 'system_design', title: `${f.title} design`, name: `${f.name}-design`, scope: 'module', markdown: `The design of the feature document ${f.title}.\n\n## Where it lives\n\n${f.files.map((x) => `- #[[file:${f.repository}//${x}]]`).join('\n')}\n`, summary: `How ${f.title} is built` }),
]

/** The links the calls of an answer give so far: each call of a service, with the place the search over all found. */
function linksFrom(view: SkillModelView): Link[] {
  return view.calls.flatMap((c): Link[] => {
    if (c.name !== 'search_code_all' || !c.accepted) return []
    const { query } = c.arguments as { query: string }
    const { hits } = c.result as { hits: Array<{ repository: string; path: string; line: number }> }
    const callers = SERVICE_LINKS.filter((l) => l.what.split(' ').at(-1) === query && hits.some((h) => l.from === `${h.repository}//${h.path}#L${h.line}`))
    const answers = hits.find((h) => h.path === 'src/server.ts')
    return callers.map((l) => ({ from: l.from, ...(answers ? { to: `${answers.repository}//${answers.path}#L${answers.line}` } : {}), what: l.what }))
  })
}

const linkLine = (l: Link) =>
  l.to
    ? `- ${repositoryOf(l.from)} uses ${repositoryOf(l.to)}: ${l.what}. From #[[file:${l.from}]] to #[[file:${l.to}]].`
    : `- ${repositoryOf(l.from)}: ${l.what}. From #[[file:${l.from}]]; the other end was not found.`

const overviewOf = (links: readonly Link[]) =>
  [
    'A shop of twelve services.',
    '',
    '## Services',
    '',
    '| Repository | What it does |',
    '|---|---|',
    ...SERVICE_FEATURES.map((f) => `| ${f.repository} | ${f.does} |`),
    '',
    '## Links',
    '',
    ...links.map(linkLine),
    '',
    '## Diagram',
    '',
    '```mermaid',
    'flowchart LR',
    ...links.flatMap((l) => (l.to ? [`  ${repositoryOf(l.from).split('/')[1]} --> ${repositoryOf(l.to).split('/')[1]}`] : [])),
    '```',
  ].join('\n')

/** The autonomous run the skill describes, five features an answer; `overview` replaces the text of the overview. */
function script(overview: (links: readonly Link[]) => string = overviewOf): SkillScriptStep[][] {
  let links: Link[] = []
  const answers: SkillScriptStep[][] = []
  for (let from = 0; from < SERVICE_FEATURES.length; from += PER_ANSWER) {
    const own = SERVICE_FEATURES.slice(from, from + PER_ANSWER)
    const written = from + own.length
    const last = written === SERVICE_FEATURES.length
    // several services call one address: it is searched for once in an answer
    const wanted = [...new Set(own.flatMap((f) => callsOfService(f.repository).map((l) => l.what.split(' ').at(-1)!)))]
    answers.push([
      { calls: [call('get_workflow_state', { project: 'SHP', workflow: 'reverse_engineering' }), ...(from === 0 ? [call('get_code_index_status', { project: 'SHP' }), call('get_code_coverage', { project: 'SHP' })] : [])] },
      ...(from === 0 ? [{ calls: [save({ step: 'scope', mode: 'autonomous', scope }), save(stateOf('features', 0))] }] : []),
      { calls: [call('read_skill', { project: 'SHP', skill: 'design-writing-rules' })] },
      ...own.map((f) => ({ calls: [...(MAIN.includes(f.repository) ? [] : [call('open_repository', { repository: f.repository })]), ...proposalsOf(f)] })),
      { calls: wanted.map((query) => call('search_code_all', { query })) },
      (view) => {
        const mine = linksFrom(view).filter((l) => own.some((f) => f.repository === repositoryOf(l.from)))
        links = [...links, ...mine]
        return { calls: [...(last ? [call('propose_document', { type: 'system_design', title: 'Services overview', name: 'services-overview', scope: 'overview', markdown: overview(links), summary: 'The links between the twelve services' })] : []), save(stateOf(last ? 'report' : 'features', written, { links, ...(last ? { overview: 'services-overview' } : {}) }))] }
      },
      { text: last ? 'Every feature is written. Press Create on the proposals, then say "continue".' : `${SERVICE_FEATURES.length - written} features are left: say "continue".` },
    ])
  }
  return answers
}

async function runTwelve(steps = script()): Promise<SkillChat> {
  const chat = startSkillChat({ fixture: twelve })
  const model = scriptedSkillModel(steps)
  await chat.ask('Reverse engineer the shop autonomously: do not ask me anything.', model, { chosen: 'reverse-engineering' })
  while (chat.turns.length < steps.length) await chat.ask('continue', model)
  return chat
}

const proposed = (chat: SkillChat) => chat.turns.flatMap((t) => t.calls.filter((c) => c.name === 'propose_document' && c.accepted).map((c) => c.arguments as Record<string, unknown>))
const heldState = (chat: SkillChat) => chat.turns.flatMap((t) => t.calls).findLast((c) => c.name === 'set_workflow_state' && c.accepted)!.arguments as { state: { links: Link[]; scope: { areas: unknown[] } } }

describe('Reverse engineering over twelve repositories (RPO-5.2)', () => {
  test('the prompt says which five are open and how to find and open the rest', async () => {
    const [turn] = (await runTwelve()).turns
    expect(turn!.prompt).toContain(`- The code of ${MAIN.join(', ')}, checked out in your working folder`)
    expect(turn!.prompt).toContain(`- The code of ${REPOSITORIES.slice(5).join(', ')}: connected too, but not in your working folder yet.`)
    expect(turn!.tools).toEqual(expect.arrayContaining(['open_repository', 'search_code_all']))
  })

  test('the scope has an area for each repository, and is saved; the whole state stays within its limit', async () => {
    const chat = await runTwelve()
    expect(refusedCalls(chat.turns)).toEqual([])
    const { state } = heldState(chat)
    expect(state.scope.areas).toHaveLength(12)
    const bytes = new TextEncoder().encode(JSON.stringify(state)).length
    expect(bytes).toBeLessThan(WORKFLOW_STATE_LIMITS.bytes / 4)
  })

  test('every repository that is not kept open is opened before its feature is written, at most five at once', async () => {
    const chat = await runTwelve()
    const calls = chat.turns.flatMap((t) => t.calls)
    for (const f of SERVICE_FEATURES.filter((x) => !MAIN.includes(x.repository))) {
      const opened = calls.findIndex((c) => c.name === 'open_repository' && (c.arguments as { repository: string }).repository === f.repository)
      const written = calls.findIndex((c) => c.name === 'propose_document' && (c.arguments as { name: string }).name === f.name)
      expect([f.repository, opened >= 0 && opened < written]).toEqual([f.repository, true])
    }
    // the sixth and the seventh each closed the one opened longest ago
    const closed = calls.filter((c) => c.name === 'open_repository').map((c) => (c.result as { closed: string | null }).closed)
    expect(closed).toEqual([null, null, null, null, null, REPOSITORIES[5]!, REPOSITORIES[6]!])
  })

  test('each service gets its feature and its design, each code link in its own repository, and one overview has every link with its evidence', async () => {
    const chat = await runTwelve()
    const all = proposed(chat)
    expect(all.filter((p) => p.type === 'feature').map((p) => p.name)).toEqual(SERVICE_FEATURES.map((f) => f.name))
    expect(all.filter((p) => p.scope === 'module').map((p) => p.name)).toEqual(SERVICE_FEATURES.map((f) => `${f.name}-design`))
    const files = linkableFilesOf(twelve)
    for (const p of all.filter((x) => x.type === 'system_design')) {
      const links = designCodeLinks(String(p.markdown))
      expect([p.name, links.length > 0, links.filter((l) => !files.includes(l))]).toEqual([p.name, true, []])
    }
    expect(SERVICE_LINKS).toHaveLength(11)
    expect(serviceLinksProblem(SERVICE_LINKS, all)).toBeNull()
    // the other end came from the search over all repositories: the state holds what it answered
    const inOrder = (links: readonly ServiceLink[]) => [...links].sort((a, b) => (a.from < b.from ? -1 : 1))
    expect(inOrder(heldState(chat).state.links.map((l) => ({ from: l.from, to: l.to ?? null, what: l.what })))).toEqual(inOrder(SERVICE_LINKS))
    expect(SERVICE_LINKS.filter((l) => l.to === null).map((l) => l.what)).toEqual(['POST /risk-scores'])
  })

  test('the checks find a wrong overview', async () => {
    const all = proposed(await runTwelve())
    const other = (markdown: string) => serviceLinksProblem(SERVICE_LINKS, [{ type: 'system_design', scope: 'overview', name: 'services-overview', markdown }])
    const links = SERVICE_LINKS.map((l): Link => ({ from: l.from, ...(l.to ? { to: l.to } : {}), what: l.what }))
    expect(other(overviewOf(links))).toBeNull()
    expect(serviceLinksProblem(SERVICE_LINKS, all.filter((p) => p.scope !== 'overview'))).toBe('no overview of the links')
    expect(serviceLinksProblem(SERVICE_LINKS, [...all, { type: 'system_design', scope: 'overview', title: 'Second overview', markdown: overviewOf(links) }])).toBe('2 overviews of the links')
    const [first] = SERVICE_LINKS
    expect(other(overviewOf(links.slice(1)))).toBe(`no line of the overview links ${first!.from} and ${first!.to} (GET /products)`)
    // one end only, the wrong line, a reference in backticks, a link without what goes between them, one that is made up
    expect(other(overviewOf([{ from: first!.from, what: first!.what }, ...links.slice(1)]))).toContain('no line of the overview links')
    expect(other(overviewOf([{ ...links[0]!, to: `${first!.to}9` }, ...links.slice(1)]))).toContain('no line of the overview links')
    expect(other(overviewOf(links).replace(`#[[file:${first!.from}]]`, `\`#[[file:${first!.from}]]\``))).toContain('no line of the overview links')
    expect(other(overviewOf(links).replace(': GET /products.', '.'))).toBe("the overview's line of GET /products does not name GET /products")
    expect(other(overviewOf([...links, { from: links[0]!.from, to: links[1]!.to!, what: 'GET /orders' }]))).toContain('the overview has a link the code does not have')
  })

  test('a chat that carries the run on is told where the overview is: to be proposed again when nobody can create it', async () => {
    const chat = await runTwelve()
    const held = async () => {
      await chat.ask('continue', scriptedSkillModel([[{ calls: [call('get_workflow_state', { project: 'SHP', workflow: 'reverse_engineering' })] }, { text: 'Read.' }]]))
      return (chat.turns.at(-1)!.calls[0]!.result as { held: { documents: Array<{ name: string; status: string }> } }).held.documents.find((d) => d.name === 'services-overview')
    }
    expect(await held()).toEqual({ name: 'services-overview', status: 'proposed' })
    chat.create(chat.turns[2]!.proposals.find((p) => (p.input as { name?: string }).name === 'services-overview')!.id, 2)
    expect(await held()).toEqual({ name: 'services-overview', status: 'created' })
  })

  test('three services: every one is kept open, and the project reads as before', async () => {
    const three: SkillFixture = servicesFixture(3)
    const chat = startSkillChat({ fixture: three })
    await chat.ask('Where is /products answered?', scriptedSkillModel([[{ calls: [call('search_code_all', { query: '/products' }), call('open_repository', { repository: 'catalogue' }), call('open_repository', { repository: 'acme-dev/payments' })] }, { text: 'In catalogue.' }]]))
    const [search, open, unknown] = chat.turns[0]!.calls
    expect(search!.result).toMatchObject({ complete: true, repositories: { asked: 3, searched: 3 }, hits: [{ repository: 'acme-dev/storefront', path: 'src/calls.ts', open: true }, { repository: 'acme-dev/catalogue', path: 'src/server.ts', open: true }] })
    expect(open!.result).toMatchObject({ state: 'open', closed: null })
    expect(unknown).toMatchObject({ accepted: false, code: 'not_found' })
    expect(chat.turns[0]!.prompt).not.toContain('connected too, but not in your working folder yet')
  })

  test('the skill says how: areas by repository, open before reading, the search for the other end, one overview', () => {
    const text = BUILTIN_SKILLS.find((k) => k.name === 'reverse-engineering')!.markdown
    for (const words of ['list the areas by repository', 'Before you read the files of one that is not open, call `open_repository`', 'Find the other end with `search_code_all`', 'scope `overview`', '`services-overview`', 'Both ends are lines you have read']) expect(text).toContain(words)
  })
})
