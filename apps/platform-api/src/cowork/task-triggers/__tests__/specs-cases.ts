/**
 * How everything happens that a trigger of Specs waits for, through platform-api's own routes: for the test of each trigger (`specs-triggers.integration.ts`)
 * and for the one over all triggers of a task (`every-trigger.integration.ts`).
 */
import { expect } from 'bun:test'
import type { AUTOMATION_TRIGGER_TYPES, TaskTrigger } from '@nexgile/platform-client'
import { MINUTE } from '../../task-starts/__tests__/world.ts'
import type { Project, TriggersWorld } from './triggers-world.ts'

export interface SpecsCase {
  trigger: (p: Project) => Partial<TaskTrigger>
  /** Has it happen; the fields that the run gets of it. */
  happens: (p: Project) => Promise<Record<string, unknown>>
}

/** `t`: the world, which a test makes before its first case. `named`: what something is called that has to have a name of its own, where a case happens more than once in a project. */
export function specsCases(t: () => TriggersWorld, named: (name: string) => string = (name) => name) {
  const post = async (path: string, body: unknown, status = 201, who = t().P.editor) => t().must(await t().specs(who, 'POST', `${path}`, body), status)
  async function aSpec(p: Project, name = 'Refunds without a form') {
    const made = await post(`/spec-projects/${p.id}/specs`, { name: named(name), type: 'feature' })
    return { id: made.id as string, slug: made.slug as string, documents: Object.fromEntries((made.documents as Array<{ kind: string; id: string }>).map((d) => [d.kind, d.id])) as Record<string, string> }
  }
  const anItem = async (p: Project, more: Record<string, unknown> = {}) => (await post(`/spec-projects/${p.id}/work-items`, { title: 'Customers get no receipt', ...more })) as { id: string; key: string; version: number }
  const aFile = async (p: Project, name: string) => {
    const id = Bun.randomUUIDv7()
    await t().w.t.admin`
      insert into knowledge_files (id, org_id, project_id, name, kind, status, current_version, created_by, created_at, updated_at)
      values (${id}, ${t().A}, ${p.id}, ${named(name)}, 'note', 'ready', 1, ${t().P.editor.userId}, ${new Date(t().w.clock.now)}, ${new Date(t().w.clock.now)})`
    return id
  }
  const fileData = (p: Project, version: number) => ({ project_id: p.id, version, kind: 'note', size_bytes: 10, content_type: 'text/markdown' })
  const revision = async (documentId: string) => ((await t().w.t.admin`select revision::int as n from spec_documents where id = ${documentId}`) as unknown as Array<{ n: number }>)[0]!.n
  const edited = (p: Project, documentId: string, at?: number) =>
    t().activity(p, 'specs.document.changed', 'spec_document', documentId, { project_id: p.id, revision: 2, size_bytes: 10, previous_size_bytes: 9 }, at === undefined ? {} : { at })
  const link = (rest: string) => expect.stringMatching(new RegExp(`^https?://[^ ]+/o/[^/ ]+/specs/TA..${rest}$`))
  const CASES: Record<Exclude<(typeof AUTOMATION_TRIGGER_TYPES)[number], 'schedule' | 'once' | 'code_push'>, SpecsCase> = {
    document_created: {
      trigger: () => ({ kinds: ['requirements'] }),
      async happens(p) {
        const spec = await aSpec(p)
        return { title: 'Refunds without a form', kind: expect.stringContaining('requirements'), spec: spec.id, link: link(`/s/${spec.slug}`) }
      },
    },
    document_edited: {
      trigger: () => ({ quietMinutes: 10 }),
      async happens(p) {
        const spec = await aSpec(p, 'Edited')
        await edited(p, spec.documents.requirements!)
        await t().settle()
        t().later(10 * MINUTE)
        return { title: 'Edited', kind: 'requirements', document: spec.documents.requirements, spec: spec.id, link: link(`/s/${spec.slug}.*`) }
      },
    },
    knowledge_file_added: {
      trigger: () => ({}),
      async happens(p) {
        const id = await aFile(p, 'Opening hours.md')
        await t().activity(p, 'specs.knowledge.file_added', 'knowledge_file', id, fileData(p, 1))
        return { title: 'Opening hours.md', file: id, link: link(`/knowledge/${id}`) }
      },
    },
    knowledge_file_changed: {
      trigger: () => ({}),
      async happens(p) {
        const id = await aFile(p, 'Prices.md')
        await t().activity(p, 'specs.knowledge.file_changed', 'knowledge_file', id, { project_id: p.id, version: 2, kind: 'note', content_type: 'text/markdown' })
        return { title: 'Prices.md', file: id }
      },
    },
    work_item_created: {
      trigger: () => ({ labels: ['Error'] }),
      async happens(p) {
        const item = await anItem(p, { labels: ['error', 'checkout'], type: 'bug' })
        return { key: item.key, title: 'Customers get no receipt', type: 'bug', status: 'backlog', labels: 'checkout, error', link: link(`/items/${item.key}`) }
      },
    },
    work_item_labeled: {
      trigger: () => ({ labels: ['build-it'], itemTypes: ['bug'] }),
      async happens(p) {
        const item = await anItem(p, { type: 'bug' })
        t().must(await t().specs(t().P.editor, 'PATCH', `/work-items/${item.id}`, { version: item.version, labels: ['Build It'] }))
        return { key: item.key, label: 'Build It', labels: 'Build It' }
      },
    },
    work_item_status: {
      trigger: () => ({ from: ['backlog'], to: ['ready'] }),
      async happens(p) {
        const item = await anItem(p)
        t().must(await t().specs(t().P.editor, 'PATCH', `/work-items/${item.id}`, { version: item.version, status: 'ready' }))
        return { key: item.key, status: 'ready', statusTo: 'ready', statusFrom: 'backlog' }
      },
    },
    feedback_created: {
      trigger: () => ({}),
      async happens(p) {
        await post(`/spec-projects/${p.id}/feedback`, { title: 'The receipt never comes', body: 'I paid three days ago.' })
        return { feedback: expect.stringMatching(/^FB-\d+$/), title: 'The receipt never comes', text: 'I paid three days ago.', link: link('/feedback/FB-\\d+') }
      },
    },
    test_case_created: {
      trigger: () => ({}),
      async happens(p) {
        await aCase(p, 'Pay with a gift card')
        return { case: expect.stringMatching(/^TC-\d+$/), title: 'Pay with a gift card' }
      },
    },
    test_case_edited: {
      trigger: () => ({ quietMinutes: 5 }),
      async happens(p) {
        const made = await aCase(p, 'Pay with a card')
        t().must(await t().specs(t().P.editor, 'PATCH', `/test-cases/${made.id}`, { version: made.version, title: 'Pay with any card' }))
        await t().justNow(made.id)
        await t().settle()
        t().later(5 * MINUTE)
        return { case: expect.stringMatching(/^TC-\d+$/), title: 'Pay with any card' }
      },
    },
    test_run_completed: {
      trigger: () => ({ failedOnly: true }),
      async happens(p) {
        const { id } = await aRun(p, 'fail')
        return { title: 'Release 2.4', testRunId: id, pass: '0', fail: '1', untested: '0' }
      },
    },
    bug_reported: {
      trigger: () => ({}),
      async happens(p) {
        await post(`/spec-projects/${p.id}/test-bugs`, { title: 'Charged twice', description: 'Press Pay twice.' })
        return { bug: expect.stringMatching(/^BUG-\d+$/), title: 'Charged twice', text: 'Press Pay twice.' }
      },
    },
    review_requested: {
      trigger: () => ({ phases: ['requirements'] }),
      async happens(p) {
        const spec = await aSpec(p, 'To review')
        await post(`/specs/${spec.id}/phases/requirements/review-requests`, { userIds: [t().P.owner.userId] })
        return { phase: 'requirements', title: 'To review', spec: spec.id, document: spec.documents.requirements }
      },
    },
    phase_approved: {
      trigger: () => ({ phases: ['requirements'] }),
      async happens(p) {
        const spec = await aSpec(p, 'Approved')
        await post(`/specs/${spec.id}/phases/requirements/approve`, { revision: await revision(spec.documents.requirements!) }, 200, t().P.owner)
        return { phase: 'requirements', title: 'Approved' }
      },
    },
    phase_reopened: {
      trigger: () => ({}),
      async happens(p) {
        const spec = await aSpec(p, 'Open again')
        await post(`/specs/${spec.id}/phases/requirements/approve`, { revision: await revision(spec.documents.requirements!) }, 200, t().P.owner)
        await post(`/specs/${spec.id}/phases/requirements/reopen`, { reason: 'Something is missing' }, 200, t().P.owner)
        return { phase: 'requirements', title: 'Open again' }
      },
    },
    release_frozen: {
      trigger: () => ({}),
      async happens(p) {
        const spec = await aSpec(p, 'In a release')
        const { release } = await post(`/spec-projects/${p.id}/releases`, { name: named('Release 4.2'), kind: 'baseline', freeze: true, scope: { type: 'specs', specIds: [spec.id] } }, 201, t().P.owner)
        return { title: 'Release 4.2', release: release.id, documents: '3', openPoints: '0', unapprovedPhases: '3' }
      },
    },
  }
  async function aCase(p: Project, title: string): Promise<{ id: string; version: number }> {
    return (await post(`/spec-projects/${p.id}/test-cases`, { title, steps: [{ action: 'Pay', expected: 'It is paid' }], status: 'active' })).testCase
  }
  async function aRun(p: Project, result: 'pass' | 'fail'): Promise<{ id: string }> {
    const one = await aCase(p, `Case ${Math.random()}`)
    const { run } = await post(`/spec-projects/${p.id}/test-runs`, { name: 'Release 2.4', caseIds: [one.id] })
    await post(`/test-runs/${run.id}/start`, {}, 200)
    const { items } = t().must(await t().specs(t().P.editor, 'GET', `/test-runs/${run.id}/executions`))
    t().must(await t().specs(t().P.editor, 'PATCH', `/test-executions/${items[0].id}`, { version: items[0].version, result, ...(result === 'fail' ? { comment: 'It is not paid' } : {}) }))
    await post(`/test-runs/${run.id}/end`, {}, 200)
    return { id: run.id }
  }
  return { post, aSpec, anItem, aFile, fileData, revision, edited, aCase, aRun, CASES }
}
