/**
 * The bar above a spec's document (`DocumentAgentBar`), rendered with `react-dom/server` and the real English strings:
 * a document nobody wrote yet offers Draft with agent, a job at work shows its status and the way to it on a narrow page
 * only, and a written document without a job has no bar.
 */
import { describe, expect, test } from 'bun:test'
import { render, textOf } from '../../__tests__/fixtures'
import { DocumentAgentBarView } from '../DocumentAgentBar'

const noop = () => {}
const view = (o: { emptyFile?: string | null; jobStatus?: string | null }) => render(<DocumentAgentBarView emptyFile={o.emptyFile ?? null} jobStatus={o.jobStatus ?? null} onDraft={noop} onShowJob={noop} />)

describe('the bar above a document', () => {
  test('a document nobody wrote yet says so and offers Draft with agent', () => {
    const html = view({ emptyFile: 'design.md' })
    expect(textOf(html)).toContain('design.md is not written yet')
    expect(html).toMatch(/<button[^>]*data-start-draft-button=""[^>]*>Draft with agent/)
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
})
