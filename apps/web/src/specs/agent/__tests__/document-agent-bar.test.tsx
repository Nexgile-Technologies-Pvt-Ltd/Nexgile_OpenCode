/**
 * The bar above a spec's document (`DocumentAgentBar`), rendered with `react-dom/server` and the real English strings:
 * a document nobody wrote yet offers Draft with agent, a job at work shows its status and the way to it on a narrow page
 * only, and a written document without a job has no bar.
 */
import { describe, expect, test } from 'bun:test'
import { render, textOf } from '../../__tests__/fixtures'
import { DocumentAgentBarView, notWritten } from '../DocumentAgentBar'

const noop = () => {}
const view = (o: { emptyFile?: string | null; draftWaits?: boolean; jobStatus?: string | null }) => render(<DocumentAgentBarView emptyFile={o.emptyFile ?? null} draftWaits={o.draftWaits} jobStatus={o.jobStatus ?? null} onDraft={noop} onShowJob={noop} />)

describe('the bar above a document', () => {
  test('a document nobody wrote yet says so and offers Draft with agent', () => {
    const html = view({ emptyFile: 'design.md' })
    expect(textOf(html)).toContain('design.md is not written yet')
    expect(html).toMatch(/<button[^>]*data-start-draft-button=""[^>]*>Draft with agent/)
  })

  test("a draft that waits for the person's answer is said and shown, and no second one is offered", () => {
    const html = view({ emptyFile: 'requirements.md', draftWaits: true })
    expect(textOf(html)).toContain("The agent's draft of requirements.md waits for your answer.")
    expect(html).toMatch(/<button[^>]*data-draft-waits-show=""[^>]*>Show the draft/)
    expect(html).not.toContain('Draft with agent')
    // written by hand meanwhile: the Agent tab says it, the bar is gone
    expect(textOf(view({ draftWaits: true }))).toBe('')
  })

  test("while the agent works, a narrow page shows the job's status and the way to it instead", () => {
    const html = view({ emptyFile: 'design.md', jobStatus: 'Draft: Running' })
    expect(textOf(html)).toContain('Draft: Running')
    expect(html).toContain('data-agent-job-show')
    expect(html).toContain('lg:hidden')
    expect(html).not.toContain('data-start-draft')
  })

  test('a written document without a job has no bar', () => {
    expect(textOf(view({}))).toBe('')
  })

  test('it stands on the current document of a flow, and in a Quick spec on the first one that nobody wrote', () => {
    const phase = (o: Record<string, unknown>) => ({ documentId: 'r', state: 'current', starter: true, pendingSuggestions: 0, ...o }) as never
    const requirements = { documentId: 'r', kind: 'requirements' }
    const design = { documentId: 'd', kind: 'design' }
    const flow = { phases: [phase({}), phase({ documentId: 'd', state: 'waiting', starter: undefined })] }
    expect([requirements, design].map((doc) => notWritten(flow, doc))).toEqual([true, false])
    expect(notWritten({ phases: [phase({ starter: false })] }, requirements)).toBe(false)
    expect(notWritten({ phases: [phase({ pendingSuggestions: 1 })] }, requirements)).toBe(false)
    // a Quick spec has no phases: the server names the document
    expect([requirements, design].map((doc) => notWritten({ phases: [], nextToWrite: 'design' }, doc))).toEqual([false, true])
    expect([requirements, design].map((doc) => notWritten({ phases: [] }, doc))).toEqual([false, false])
  })
})
