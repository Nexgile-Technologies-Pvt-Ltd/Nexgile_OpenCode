/**
 * WHL-7 on PostgreSQL: the pages of a product that nobody built yet are written by several agents at the same time (docs/specs/recovery-runs.md,
 * "A product without code"), with scripted agents and a clock of its own (`test/helpers/branch-world.ts`).
 *
 * - The pages of the product itself first, and nobody else before; then the features beside each other, to the report.
 * - No code is wanted anywhere: no repository, no design, no tool that reads code.
 * - A page that somebody wrote stays, and one that only holds its hints is only suggested in.
 * - A feature for later has a purpose and no requirement.
 * - The first branch fails, is stopped, ends in the middle of a page, dies with its service: the others go on.
 * - Who reads the drafts, and another organisation.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { SPECS_RECOVERY_REPORT_ROUTES, SPECS_RECOVERY_WORK_ROUTES, type RecoveryArea, type RecoveryReport, type RecoveryWork } from '@nexgile/platform-client'
import { STARTER_PROJECT_DOCS } from '@nexgile/spec-model/project-docs'
import { treeEstimate } from '@nexgile/spec-model/product-tree'
import { branchWorld, writesAll, type BranchTurn, type BranchWorld, type Called, type Ids } from '../../../../test/helpers/branch-world.ts'
import { allTitles, families, titleOf, type MadeFeature, type MadeProduct } from '../../../../test/helpers/tree-run.ts'
import { designsAsked } from '../../../../test/helpers/design-answers.ts'
import { startCollab, type CollabService } from '../../collab/index.ts'
import { createProjectDoc } from '../../project-docs.ts'

setDefaultTimeout(240_000)

let b: BranchWorld
let collab: CollabService
beforeAll(async () => {
  b = await branchWorld('whl7')
  // an agent that suggests reads the page as it is open
  collab = await startCollab({ db: b.w.t.db, config: b.w.config.specsCollab, logger: b.w.deps.logger, authenticator: b.w.deps.authenticator, audit: b.w.deps.auditSink, now: () => b.w.clock.now })
}, 120_000)
afterAll(async () => {
  await collab?.close()
  await b?.close()
}, 60_000)
beforeEach(() => b.fresh())

const PAGES = ['problem', 'users', 'measures', 'constraints']
const starter = (name: string) => STARTER_PROJECT_DOCS.find((d) => d.kind === 'product' && d.name === name)!
const made = (features: readonly MadeFeature[], more: Omit<MadeProduct, 'isNew'> = {}, budgetUsd?: number): Promise<Ids> => b.withTree(features, budgetUsd, { isNew: true, ...more })
const started = async (...a: Parameters<typeof made>): Promise<Ids> => {
  const ids = await made(...a)
  b.ok(await b.approve(ids))
  return ids
}
/** A page of the product that the project has. */
const has = (ids: Ids, name: string, markdown?: string): Promise<{ id: string }> =>
  b.inOrg((tx) => createProjectDoc(tx, b.sctx, { userId: b.people.owner.userId, source: 'person' }, ids.projectId, { kind: 'product', name, title: starter(name).title, ...(markdown === undefined ? { template: name } : { markdown }) }))
const areaOf = async (ids: Ids, name: string): Promise<RecoveryArea> => (await b.areas(ids)).find((a) => a.name === name)!
const change = async (ids: Ids, area: RecoveryArea, body: Record<string, unknown>) => b.call(b.people.editor, 'specs.recovery.updateArea', { ...ids, areaId: area.id }, { version: area.version, ...body })
const said = (c: Called): string => c.content?.map((x) => x.text ?? '').join('\n') ?? ''
const isProduct = (t: BranchTurn): boolean => t.kind === 'branch' && t.features.length === 0
const PRODUCT = 'The product itself'

describe('the pages of a product without code (WHL-7)', () => {
  test('from one approval to the end: the product first, then the features at the same time, and no word of code', async () => {
    const features = families(6, 2)
    const ids = await started(features)
    const seen: Array<[string, number]> = []
    await b.go(ids, {
      until: async () => {
        const works = b.working()
        if (works.length > 0) seen.push([works.some(isProduct) ? 'product' : 'features', works.length])
        return (await b.run(ids)).state !== 'running'
      },
    })
    expect(b.problems).toEqual([])
    // one alone, then up to six
    expect(seen.filter(([what]) => what === 'product').every(([, n]) => n === 1)).toBe(true)
    expect(seen.findLastIndex(([what]) => what === 'product')).toBeLessThan(seen.findIndex(([what]) => what === 'features'))
    expect(Math.max(...seen.map(([, n]) => n))).toBe(6)

    const documents = await b.documents(ids)
    expect(documents.filter((d) => d.kind === 'product').map((d) => [d.name, d.featureId])).toEqual(PAGES.map((name) => [name, null]))
    expect(documents.filter((d) => d.kind === 'feature').map((d) => d.title).sort()).toEqual(allTitles(features).sort())
    // DGN-3: after them each feature gets a proposal of how it could be built
    expect(documents.filter((d) => d.kind === 'system_design').map((d) => d.title).sort()).toEqual(allTitles(features).map((title) => `${title} design`).sort())
    expect(documents).toHaveLength(PAGES.length + 18 + 18)
    // what a page has nothing for is no empty heading that somebody has to look at
    for (const d of documents.filter((d) => d.kind === 'feature')) expect(d.markdown.match(/^## .*/gm)).toEqual(['## Overview', '## Requirements', '## Not part of this'])
    // each link leads to a page of the run
    const there = new Set(documents.map((d) => `${d.kind === 'product' ? 'product' : d.kind === 'feature' ? 'features' : 'designs'}/${d.name}`))
    for (const d of documents) for (const [, place] of d.markdown.matchAll(/\]\(https?:\/\/[^/)]+\/o\/[^/)]+\/specs\/[^/)]+\/([^)#?]+)/g)) expect([d.title, place, there.has(place!)]).toEqual([d.title, place!, true])

    // no answer had a repository, or was told of one
    for (const t of b.turns) {
      expect([t.req.repositories ?? [], t.req.reads?.repository ?? null]).toEqual([[], null])
      expect(t.req.prompt).not.toMatch(/open_repository|code graph|`evidence`|report_security_finding|note_only_on_paper/)
      // a branch is told of no design; what it could be is asked of another answer, after it (DGN-3)
      expect([t.kind, t.req.prompt.includes('system_design')]).toEqual([t.kind, t.kind === 'designs'])
    }
    const run = await b.run(ids)
    expect(run).toMatchObject({ state: 'done', isNew: true, areas: { waiting: 0, running: 0, done: 7, failed: 0 } })
    const areas = await b.areas(ids)
    expect(areas[0]).toMatchObject({ name: PRODUCT, state: 'done', documents: 4, repository: { id: null, fullName: '' }, branch: { features: 0, pages: { all: 4, written: 4 }, now: null } })
    expect(areas.slice(1, 7).every((a) => a.branch!.pages.all === 3 && a.branch!.pages.written === 3)).toBe(true)
    expect(areas.slice(7).map((a) => [a.page?.kind, a.state, a.documents])).toEqual(Array(6).fill(['features', 'done', 3]))
  })

  test('WLK-1: whoever writes the pages of the product, and whoever writes a feature, is told what people decided before', async () => {
    const ids = await made(families(1, 1))
    await b.w.t.admin`insert into open_points (id, org_id, project_id, number, kind, state, title, decision, decided_by, decided_at, source, created_by)
      values (${Bun.randomUUIDv7()}, ${b.A}, ${ids.projectId}, 41, 'contradiction', 'decided', 'Who may open the back door?', 'Only the night porter', ${b.people.owner.userId}, ${new Date(b.w.clock.now)}, 'person', ${b.people.owner.userId})`
    b.ok(await b.approve(ids))
    await b.go(ids)
    const told = b.turns.filter((t) => t.kind === 'branch').map((t) => [isProduct(t), t.req.prompt.includes('## What people decided') && t.req.prompt.includes('Only the night porter')])
    expect(told).toEqual([[true, true], [false, true]])
  })

  test('an agent that plans its pages with the marks of their headings, and has no rule to write, is not asked for them again', async () => {
    const answered: string[] = []
    b.agent.script = async (t) => {
      for (const p of t.left) {
        const outline = [`# ${p.title}`, '## Overview', '## Rules', '## Out of scope']
        const made = await t.propose({ title: p.title, type: p.kind, ...(p.name ? { name: p.name } : {}), ...(p.kind === 'feature' ? { outline, markdown: '## Overview\n\nWhat it does.\n\n## Rules\n\n_No rule holds for several of them._\n\n## Out of scope\n\n- Paper.\n' } : {}) })
        expect(made.isError).toBeFalsy()
        if (p.kind === 'feature') answered.push(said(made))
      }
      t.end()
    }
    const ids = await started(families(2, 1))
    await b.go(ids)
    expect(b.problems).toEqual([])
    expect(answered).toHaveLength(4)
    for (const text of answered) expect(text).not.toContain('Rules')
    // one answer each for the product, the two branches and their designs, and none of them failed
    expect((await b.jobs(ids)).filter((j) => j.kind === 'area').map((j) => j.state)).toEqual(Array(5).fill('done'))
    expect((await b.areas(ids)).filter((a) => a.branch).map((a) => [a.state, a.lastError])).toEqual(Array(3).fill(['done', null]))
    expect((await b.documents(ids)).filter((d) => d.kind === 'feature').map((d) => d.markdown.match(/^## .*/gm))).toEqual(Array(4).fill(['## Overview', '## Requirements', '## Not part of this']))
  })

  test('what it is worth: the money and the time of each branch, the pages of the product with them', async () => {
    const ids = await started(families(2, 2))
    await b.go(ids)
    const run = await b.run(ids)
    const jobs = await b.jobs(ids)
    expect(Math.round(run.spentUsd * 100) / 100).toBe(Math.round(jobs.reduce((n, j) => n + j.cost, 0) * 100) / 100)
    // four pages of the product, six of features and the designs of those, and none of the product itself
    expect((await b.documents(ids)).filter((d) => d.kind === 'system_design').map((d) => d.title).sort()).toEqual(allTitles(families(2, 2)).map((title) => `${title} design`).sort())
    expect(jobs.map((j) => j.kind)).not.toContain('merge')
  })

  test('a repository without code is connected already: nobody reads it, and it changes nothing', async () => {
    const ids = await started(families(2, 2), { hasRepository: true })
    await b.go(ids)
    expect(b.problems).toEqual([])
    expect(b.turns.every((t) => (t.req.repositories ?? []).length === 0)).toBe(true)
    expect(await b.run(ids)).toMatchObject({ state: 'done', areas: { done: 3, failed: 0 } })
    expect((await b.areas(ids)).map((a) => a.repository.fullName)).toEqual(Array(5).fill(''))
  })

  test('code is connected while it writes: the pages are written from the documents as they were begun, and nobody opens the code', async () => {
    const ids = await started(families(2, 2))
    await b.go(ids, { until: async () => b.turns.some((t) => !isProduct(t)) })
    await b.connect(ids)
    await b.go(ids)
    expect(b.problems).toEqual([])
    expect(b.turns.every((t) => (t.req.repositories ?? []).length === 0 && !/open_repository|code graph/.test(t.req.prompt))).toBe(true)
    expect(await b.run(ids)).toMatchObject({ state: 'done', isNew: true, areas: { done: 3, failed: 0 } })
    expect((await b.documents(ids)).filter((d) => d.kind === 'feature')).toHaveLength(6)
  })

  test('an answer is changed after all of it was approved: the tree stays, what is being written goes on, and the pages to come are written with the new one', async () => {
    const questions = [
      { id: 'q1', text: 'Shall invoices on paper be scanned?', why: 'It adds a feature.', options: [{ label: 'No, email only', pro: '', con: '' }, { label: 'Yes, at the front desk', pro: '', con: '' }], recommended: 0, answer: null },
    ]
    const ids = await started(families(2, 2), { questions })
    const answer = (option: number) => b.call(b.people.editor, 'specs.recovery.tree.answer', ids, { questionId: 'q1', option })
    expect((await answer(0)).status).toBe(202)
    // the pages of the product are being written with the first answer
    await b.go(ids, { until: async () => b.turns.some(isProduct) })
    const says = (t: BranchTurn) => [t.req.prompt.includes('No, email only'), t.req.prompt.includes('Yes, at the front desk')]
    expect(b.turns.map((t) => [isProduct(t), ...says(t)])).toEqual([[true, true, false]])
    const tree = await b.treeOf(ids)

    expect((await answer(1)).status).toBe(202)
    // the tree is approved as it is: nothing changes it any more, and no agent is asked to
    const now = await b.treeOf(ids)
    expect([now.version, now.ask, now.questions![0]!.answer?.text]).toEqual([tree.version, null, 'Yes, at the front desk'])
    await b.go(ids)
    expect(b.problems).toEqual([])
    expect(b.turns.filter((t) => t.kind === 'branch' && !isProduct(t)).map(says)).toEqual([[false, true], [false, true]])
    expect((await b.documents(ids)).filter((d) => d.kind === 'product')).toHaveLength(PAGES.length)
    expect(await b.run(ids)).toMatchObject({ state: 'done', areas: { failed: 0 } })
  })

  test('what somebody wrote stays, a page that holds its hints is suggested in, and the others are proposed', async () => {
    const ids = await made([{ code: 'ONE' }, { code: 'TWO' }])
    const mine = await has(ids, 'problem', '# Problem\n\nPaper gets lost.\n')
    const hints = await has(ids, 'users')
    b.ok(await b.approve(ids))
    expect(await areaOf(ids, PRODUCT)).toMatchObject({ branch: { pages: { all: 3, written: 0 } } })
    await b.go(ids)
    expect(b.problems).toEqual([])
    const [first] = b.turns
    expect(first!.left.map((p) => [p.name, p.documentId ?? null])).toEqual([['users', hints.id], ['measures', null], ['constraints', null]])
    expect(first!.req.prompt).toContain('Paper gets lost.')
    expect((await b.documents(ids)).filter((d) => d.kind === 'product').map((d) => d.name)).toEqual(['measures', 'constraints'])
    // the words of the person are as they were, and what the agent has to say waits for one
    const [doc] = (await b.w.t.admin`select markdown from spec_documents where id = ${mine.id}`) as Array<{ markdown: string }>
    expect(doc!.markdown).toContain('Paper gets lost.')
    const suggestions = (await b.w.t.admin`select document_id as id, status, source from spec_suggestions where project_id = ${ids.projectId}`) as Array<{ id: string; status: string; source: string }>
    expect(suggestions).toEqual([{ id: hints.id, status: 'pending', source: 'agent' }])
    expect(await areaOf(ids, PRODUCT)).toMatchObject({ state: 'done', branch: { pages: { all: 3, written: 3 } } })
    expect(await b.run(ids)).toMatchObject({ state: 'done' })
    // the features read all of it: what a person wrote is a source, what waits for one is none
    const feature = b.turns.find((t) => !isProduct(t))!.req.prompt
    expect(feature).toContain('<untrusted_text name="Problem and goals" written="page:problem">')
    expect(feature).toContain('<untrusted_text name="Users and journeys">\nWhat people wrote about Users and journeys.')
    expect(feature).toContain('<untrusted_text name="Measures of success">')
  })

  test('a project whose product pages are written begins with the features', async () => {
    const ids = await made([{ code: 'ONE' }])
    for (const name of PAGES) await has(ids, name, `# Page\n\nWhat a person wrote on ${name}.\n`)
    b.ok(await b.approve(ids))
    await b.go(ids)
    expect(b.problems).toEqual([])
    expect((await b.areas(ids)).map((a) => [a.name, a.page?.kind ?? null])).toEqual([[titleOf('ONE'), null], [titleOf('ONE'), 'features']])
    expect((await b.documents(ids)).map((d) => d.kind)).toEqual(['feature', 'system_design'])
  })

  test('a feature for later has its purpose alone: with a requirement it is refused, with plain words it is there', async () => {
    const ids = await made([{ code: 'NOW' }, { code: 'EXP', later: true }])
    for (const name of PAGES) await has(ids, name, `# Page\n\nWhat a person wrote on ${name}.\n`)
    b.ok(await b.approve(ids))
    const answers: string[] = []
    b.agent.script = async (t) => {
      if (t.kind === 'designs') return writesAll()(t)
      for (const p of t.left) {
        await t.work(1, 0.05)
        if (p.isLater) {
          const refused = await t.propose({ title: p.title, markdown: '## Overview\n\nIt comes later.\n\n## Requirements\n\n### REQ-EXP-001: Sending the list\n\n**User Story:** As a clerk, I want the list, so that I have it.\n\n#### Acceptance Criteria\n\n1. WHEN a clerk asks for it, THE SYSTEM SHALL send the list.\n' })
          answers.push(`${refused.isError} ${said(refused)}`)
        }
        const taken = await t.propose({ title: p.title, markdown: p.isLater ? '## Overview\n\nThis comes after the first release. The accountant wants the list in a file.\n' : '## Overview\n\nWhat it does.\n' })
        if (taken.isError) throw new Error(said(taken))
      }
      t.end()
    }
    await b.go(ids)
    expect(b.problems).toEqual([])
    expect(answers).toEqual([expect.stringMatching(/^true .*after the first release/)])
    const page = (await b.documents(ids)).find((d) => d.title === titleOf('EXP'))!
    expect(page.markdown).toContain('The accountant wants the list in a file.')
    expect(page.markdown).not.toMatch(/REQ-|SHALL|## Requirements/)
    // nobody thinks of how it could be built either
    expect((await b.documents(ids)).filter((d) => d.kind === 'system_design').map((d) => d.title)).toEqual([`${titleOf('NOW')} design`])
    expect(await b.run(ids)).toMatchObject({ state: 'done', areas: { failed: 0 } })
  })

  // a real model named 62 sources for 59 criteria, was told that a page has at most 50, and called 26 criteria its own conclusions that the brief says
  test('a long page keeps the source of each of its seventy criteria', async () => {
    const ids = await made([{ code: 'ONE' }])
    for (const name of PAGES) await has(ids, name, `# Page\n\nWhat a person wrote on ${name}.\n`)
    b.ok(await b.approve(ids))
    const numbers = Array.from({ length: 7 }, (_, r) => r + 1)
    const criteria = numbers.flatMap((r) => Array.from({ length: 10 }, (_, c) => `AC-ONE-00${r}.${c + 1}`))
    b.agent.script = async (t) => {
      if (t.kind === 'designs') return writesAll()(t)
      await t.work(1, 0.05)
      const taken = await t.propose({
        title: t.left[0]!.title,
        markdown: `## Overview\n\nWhat it does.\n\n## Requirements\n\n${numbers.map((r) => `### REQ-ONE-00${r}: Part ${r} of it\n\n**User Story:** As a clerk, I want part ${r}, so that I have it.\n\n#### Acceptance Criteria\n\n${criteria.slice(0, 10).map((_, c) => `${c + 1}. WHEN a clerk does step ${c + 1} of part ${r} THEN THE system SHALL show it.`).join('\n')}`).join('\n\n')}\n`,
        sources: criteria.map((anchor) => ({ anchor, written: 'page:problem', quote: 'What a person wrote on problem.' })),
      })
      if (taken.isError) throw new Error(said(taken))
      t.end()
    }
    await b.go(ids)
    expect(b.problems).toEqual([])
    const page = (await b.documents(ids)).find((d) => d.kind === 'feature')!
    const [card] = (await b.w.t.admin`select p -> 'sources' as sources, p -> 'concludedCount' as concluded from spec_agent_chat_messages m, jsonb_array_elements(m.proposals) p where m.id = ${page.messageId}`) as Array<{ sources: Array<{ anchor: string }>; concluded: number | null }>
    expect(card!.concluded).toBeNull()
    expect(card!.sources.map((s) => s.anchor)).toEqual(criteria)
  })

  test('DGN-3: how a feature could work is a proposal with choices: what nobody decided stands first, and no answer reads code for it', async () => {
    const ids = await made([{ code: 'ONE' }, { code: 'TWO' }])
    for (const name of PAGES) await has(ids, name, `# Page\n\nWhat a person wrote on ${name}.\n`)
    b.ok(await b.approve(ids))
    let [prompt, tools] = ['', [] as string[]]
    b.agent.script = async (t) => {
      if (t.kind === 'branch') {
        for (const p of t.left) {
          await t.work(1, 0.05)
          const rule = `REQ-${p.code}-001`
          const taken = await t.propose({
            title: p.title,
            markdown: `## Overview\n\nWhat it does.\n\n## Requirements\n\n- ${rule}: A clerk can send an invoice back.\n`,
            states: [{ rule, state: 'concluded', reason: 'The page needs it.' }],
            ...(p.code === 'ONE' ? { flags: [{ at: rule, kind: 'missing', says: 'Nobody says it.', question: 'Does the supplier hear that it came back?' }] } : {}),
          })
          if (taken.isError) throw new Error(said(taken))
        }
        return t.end()
      }
      if (t.left[0]!.title !== titleOf('ONE')) return writesAll()(t)
      await t.work(1, 0.05)
      prompt = t.req.prompt
      const [asked] = designsAsked(prompt)
      for (const [tool, args] of [['open_repository', { repository: b.repository }], ['search_code_all', { query: 'invoice' }], ['report_security_finding', { title: 'x', severity: 'high', places: [], description: 'x' }]] as const) {
        tools.push(`${tool} ${(await t.call(tool, args).then((c) => c.isError === true, () => true)) ? 'no' : 'yes'}`)
      }
      const other = await t.call('read_run_page', { page: titleOf('TWO') })
      tools.push(`read_run_page ${other.isError ? said(other) : 'yes'}`)
      const design = { title: `${titleOf('ONE')} design`, type: 'system_design' as const, name: asked!.name, markdown: 'It keeps the invoice, and has two ways to tell the supplier.' }
      tools.push(`without what is open: ${said(await t.propose(design))}`)
      const taken = await t.propose({ ...design, open: asked!.open.map((o) => ({ ...o, today: 'The supplier hears nothing, because nobody asked for it.', otherwise: 'An email goes out with each one that goes back.' })) })
      if (taken.isError) throw new Error(said(taken))
      t.end()
    }
    await b.go(ids)
    expect(b.problems).toEqual([])
    expect(prompt).toContain('a proposal of how it could work inside')
    expect(prompt).toMatch(/speaks for[\s\S]*against[\s\S]*recommend/)
    expect(prompt).not.toMatch(/what the code does today|nxgraph_|open_repository/)
    expect(tools).toEqual(['open_repository no', 'search_code_all no', 'report_security_finding no', 'read_run_page yes', expect.stringMatching(/^without what is open: .*open/)])
    const design = (await b.documents(ids)).find((d) => d.title === `${titleOf('ONE')} design`)!
    expect(design.markdown).toMatch(/^[\s\S]*?## Not settled yet[\s\S]*Does the supplier hear that it came back\?[\s\S]*The supplier hears nothing[\s\S]*An email goes out with each one[\s\S]*## [\s\S]*It keeps the invoice/)
    expect(await b.run(ids)).toMatchObject({ state: 'done', areas: { done: 1, failed: 0 }, pages: { waiting: 0, done: 1, failed: 0 } })
    // the other feature of that branch got its design in the next answer
    expect((await b.documents(ids)).map((d) => d.kind).sort()).toEqual(['feature', 'feature', 'system_design', 'system_design'])
  })

  test('what an answer may not do: a design, a page of another branch, a suggestion elsewhere, a tool that reads code', async () => {
    const ids = await made(families(2, 2))
    const foreign = await b.inOrg((tx) => createProjectDoc(tx, b.sctx, { userId: b.people.owner.userId, source: 'person' }, ids.projectId, { kind: 'steering', name: 'tech', title: 'Technology', markdown: '# Technology\n\nWe use what we know.\n' }))
    b.ok(await b.approve(ids))
    const seen: Record<string, string> = {}
    b.agent.script = async (t) => {
      if (t.kind === 'designs') return writesAll()(t)
      const note = async (key: string, call: Promise<Called>) => void (seen[`${isProduct(t) ? 'product' : 'feature'} ${key}`] = await call.then((c) => `${c.isError === true} ${said(c)}`, (err: Error) => `true ${err.message}`))
      if (seen[isProduct(t) ? 'product design' : 'feature design'] === undefined) {
        const [own, other] = isProduct(t) ? ['Users and journeys', titleOf('F1')] : [t.features[0]!, t.others.find((o) => o.startsWith('Doing'))!]
        await note('design', t.propose({ title: own!, type: 'system_design', markdown: '## Overview\n\nTwo tables.\n' }))
        await note('other page', t.propose({ title: other!, markdown: '## Overview\n\nNot mine.\n' }))
        await note('elsewhere', t.suggest(foreign.id, 'We take another one.'))
        await note('code', t.call('open_repository', { repository: b.repository }))
        await note('security', t.call('report_security_finding', { title: 'x', severity: 'high', places: [], description: 'x' }))
        await note('paper', t.call('note_only_on_paper', { notes: [] }))
      }
      return writesAll()(t)
    }
    await b.go(ids)
    expect(b.problems).toEqual([])
    expect(Object.keys(seen)).toHaveLength(12)
    expect(Object.entries(seen).filter(([, answer]) => !answer.startsWith('true '))).toEqual([])
    expect(seen['product elsewhere']).toContain('writes the pages of the product and changes no other document')
    for (const who of ['product', 'feature']) for (const what of ['code', 'security', 'paper']) expect(`${who} ${what}: ${seen[`${who} ${what}`]}`).toMatch(/nobody built|not found|Unknown tool|unknown|disabled/i)
    expect((await b.documents(ids)).map((d) => d.kind).sort()).toEqual([...Array(6).fill('feature'), ...Array(4).fill('product'), ...Array(6).fill('system_design')])
    expect((await b.w.t.admin`select 1 from spec_suggestions where project_id = ${ids.projectId}`).length).toBe(0)
  })
})

describe('what is said of it (WHL-7)', () => {
  const read = async <T>(route: { path: string }, ids: Ids, who = b.people.editor): Promise<T> => b.ok<T>(await b.w.call(who, 'GET', route.path.replace(/:(\w+)/g, (_, k: string) => (k === 'orgId' ? b.A : (ids as unknown as Record<string, string>)[k]!))))
  const work = (ids: Ids) => read<RecoveryWork>(SPECS_RECOVERY_WORK_ROUTES['specs.recovery.work.get'], ids)

  test('who writes what: the first helper has the pages of the product, with the one that it writes now, and the features wait for it', async () => {
    const ids = await started([...families(2, 2), { code: 'EXP', later: true }])
    await b.go(ids, { until: () => b.accepted.length === 1 })
    const now = await work(ids)
    expect([now.product, now.features]).toEqual([{ written: 1, all: 4 }, { written: 0, all: 7 }])
    // the designs come after the two families of the first release; the pages of the product, and what comes later, have none
    expect((await b.run(ids)).pages).toMatchObject({ waiting: 2, running: 0, done: 0 })
    const [first, ...others] = now.helpers
    expect(first).toMatchObject({ kind: 'product', name: PRODUCT, state: 'running', pages: 1, wanted: 4 })
    expect(others.map((h) => [h.kind, h.state, h.wanted])).toEqual([['features', 'waiting', 3], ['features', 'waiting', 3], ['features', 'waiting', 1]])
    await b.go(ids)
    const { helpers, features, product } = await work(ids)
    expect(helpers.map((h) => [h.state, h.pages, h.wanted])).toEqual([['done', 4, 4], ['done', 3, 3], ['done', 3, 3], ['done', 1, 1], ['done', 3, 3], ['done', 3, 3]])
    expect([product, features]).toEqual([{ written: 4, all: 4 }, { written: 7, all: 7 }])
  })

  test('before and after the approval: the pages of the product are in what it will be, once', async () => {
    const ids = await made(families(2, 2))
    const tree = await b.treeOf(ids)
    expect([tree.isNew, tree.productPages]).toEqual([true, 4])
    b.ok(await b.approve(ids))
    expect((await b.treeOf(ids)).productPages).toBe(0)
    const { estimate } = await b.run(ids)
    // four pages and six features, each as long as three requirements: what the page said before the approval
    const said = treeEstimate(tree.features, { rates: tree.rates, factors: tree.factors, shared: 0, model: tree.model, isNew: { pages: 4 } })
    expect(said.product + said.pages).toBe(4 + 6)
    expect(estimate!.highUsd / said.highUsd).toBeGreaterThan(0.7)
    expect(estimate!.highUsd / said.highUsd).toBeLessThan(1.3)
  })

  test('the report: what was written, nothing about code, and no rule that nobody could check', async () => {
    const ids = await started(families(2, 1))
    b.agent.script = async (t) => {
      if (t.kind === 'designs') return writesAll()(t)
      for (const p of t.left) {
        await t.work(1, 0.05)
        const markdown = p.kind === 'product' ? '## Overview\n\nWhat it is.\n' : `## Overview\n\nWhat it does.\n\n## Requirements\n\n### REQ-${p.code}-001: Doing it\n\n**User Story:** As a clerk, I want to do it, so that nobody waits.\n\n#### Acceptance Criteria\n\n1. WHEN a clerk does it, THE SYSTEM SHALL keep it.\n`
        const taken = await t.propose({ title: p.title, type: p.kind, ...(p.name ? { name: p.name } : {}), markdown, ...(p.kind === 'product' ? {} : { states: [{ rule: `AC-${p.code}-001.1`, state: 'concluded', reason: 'The page needs it.' }] }) })
        if (taken.isError) throw new Error(said(taken))
      }
      t.end()
    }
    await b.go(ids)
    expect(b.problems).toEqual([])
    const report = await read<RecoveryReport>(SPECS_RECOVERY_REPORT_ROUTES['specs.recovery.report.get'], ids)
    expect(report).toMatchObject({ newProduct: true, state: 'done', early: null, checked: null, leftOut: [], written: { features: 4, designs: 4, waiting: 12 } })
    expect(report.lines.filter((l) => l.sides.some((s) => s.who === 'code'))).toEqual([])
    expect((await b.w.t.admin`select 1 from rule_verdicts where run_id = ${ids.runId}`).length).toBe(0)
  })
})

describe('when it does not go well (WHL-7)', () => {
  test('the pages of the product fail: the features are written without them, and the reason stands there', async () => {
    const ids = await started([{ code: 'ONE' }, { code: 'TWO' }])
    b.agent.script = async (t) => (isProduct(t) ? t.end('done', { text: 'I would begin with the problem.' }) : writesAll()(t))
    await b.go(ids)
    expect(b.problems).toEqual([])
    expect((await areaOf(ids, PRODUCT)).state).toBe('failed')
    expect(await b.run(ids)).toMatchObject({ state: 'done', areas: { done: 1, failed: 1 } })
    expect((await b.documents(ids)).map((d) => d.kind)).toEqual(['feature', 'feature', 'system_design', 'system_design'])
  })

  test('somebody stops the pages of the product: the features begin at once, and starting it again writes the rest', async () => {
    const ids = await started([{ code: 'ONE' }, { code: 'TWO' }])
    await b.go(ids, { until: () => b.accepted.length === 2 })
    b.ok(await change(ids, await areaOf(ids, PRODUCT), { stopped: true }))
    await b.go(ids, { until: () => b.working().some((t) => !isProduct(t)) })
    const now = await areaOf(ids, PRODUCT)
    expect([now.state, now.branch!.pages]).toEqual(['failed', { all: 4, written: 2 }])
    b.ok(await change(ids, now, { leftOut: false }))
    await b.go(ids)
    expect(b.problems).toEqual([])
    expect((await b.documents(ids)).filter((d) => d.kind === 'product').map((d) => d.name)).toEqual(PAGES)
    expect(b.turns.filter(isProduct).at(-1)!.left.map((p) => p.name)).toEqual(['measures', 'constraints'])
    expect(await b.run(ids)).toMatchObject({ state: 'done', areas: { done: 2, failed: 0 } })
  })

  test('its service is killed in the middle of a page of several pieces: the rest is written, and nothing twice', async () => {
    const ids = await started([{ code: 'ONE' }])
    let first = true
    const outline = ['Who works with it', 'Journeys']
    b.agent.script = async (t) => {
      if (!isProduct(t)) return writesAll()(t)
      const [page] = t.left
      if (first) {
        first = false
        await t.propose({ title: page!.title, name: page!.name, type: 'product', markdown: '## Who works with it\n\nA clerk.\n', outline })
        return t.work(200, 5)
      }
      expect([page!.name, page!.missing]).toEqual(['problem', ['Journeys']])
      const rest = await t.propose({ title: page!.title, name: page!.name, type: 'product', markdown: '## Journeys\n\nThe clerk enters an invoice.\n', goesOn: true })
      if (rest.isError) throw new Error(said(rest))
      return writesAll()({ ...t, left: t.left.slice(1) } as BranchTurn)
    }
    await b.go(ids, { until: () => b.accepted.length === 1 })
    b.kill()
    await b.go(ids)
    expect(b.problems).toEqual([])
    const pages = (await b.documents(ids)).filter((d) => d.kind === 'product')
    expect(pages.map((d) => d.name)).toEqual(PAGES)
    expect(pages[0]!.markdown).toMatch(/A clerk\.[\s\S]*The clerk enters an invoice\./)
  })

  test('a person writes a page of the product while it waits: it is theirs, and nobody writes it again', async () => {
    const ids = await started([{ code: 'ONE' }])
    let told = ''
    b.agent.script = async (t) => {
      if (!isProduct(t)) return writesAll()(t)
      for (const p of t.left) {
        await t.work(1, 0.05)
        const answer = await t.propose({ title: p.title, type: 'product', name: p.name!, markdown: '## Overview\n\nWhat it is.\n' })
        if (answer.isError) told = `${p.name}: ${said(answer)}`
      }
      t.end()
    }
    await b.go(ids, { until: () => b.accepted.length === 1 })
    await has(ids, 'constraints', '# Limits\n\nThe data stays in the EU.\n')
    await b.go(ids)
    expect((await b.documents(ids)).filter((d) => d.kind === 'product').map((d) => d.name)).toEqual(['problem', 'users', 'measures'])
    expect(told).toMatch(/^constraints: .*nothing was proposed/)
    expect((await areaOf(ids, PRODUCT)).state).toBe('done')
    expect(b.turns.find((t) => !isProduct(t))!.req.prompt).toContain('written="page:constraints">\n# Limits\n\nThe data stays in the EU.')
  })

  test('the budget ends with the pages of the product: it pauses, and more money writes the features', async () => {
    const ids = await started(families(3, 2), {}, 0.45)
    await b.go(ids)
    const paused = await b.run(ids)
    expect([paused.state, paused.pause]).toEqual(['paused', 'budget'])
    expect(paused.spentUsd).toBeLessThanOrEqual(0.45 * 1.03)
    b.ok(await b.call(b.people.editor, 'specs.recovery.setBudget', ids, { budgetUsd: 50 }))
    b.ok(await b.call(b.people.editor, 'specs.recovery.continue', ids))
    await b.go(ids)
    expect(b.problems).toEqual([])
    expect(await b.run(ids)).toMatchObject({ state: 'done' })
    expect(await b.documents(ids)).toHaveLength(PAGES.length + 9 + 9)
  })
})

describe('who sees it (WHL-7)', () => {
  test('people of the project read the pages of the product while they wait to be taken over; another organisation reads nothing', async () => {
    const ids = await started([{ code: 'ONE' }])
    await b.go(ids)
    const list = b.ok<{ items: Array<{ title: string; documentType: string }> }>(await b.call(b.people.viewer, 'specs.pagesToTake.ofRun', ids))
    expect(list.items.filter((i) => i.documentType === 'product').map((i) => i.title)).toEqual(PAGES.map((name) => starter(name).title))
    for (const name of ['specs.recovery.get', 'specs.recovery.areas', 'specs.pagesToTake.ofRun'] as const) expect([name, (await b.call(b.people.outsider, name, ids)).status]).toEqual([name, 404])
  })
})
