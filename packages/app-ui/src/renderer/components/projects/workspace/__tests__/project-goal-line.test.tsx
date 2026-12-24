/** The goal of a project is at the top of its page also when its chat has messages, as its settings say. */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { ProjectGoalLine } from '../ProjectGoalLine'

describe('ProjectGoalLine', () => {
  it('shows the goal as text, whole in its tooltip; nothing without one', () => {
    const html = renderToStaticMarkup(<ProjectGoalLine goal={'Try a rule <b>first</b>'} />)
    expect(html).toContain('>Try a rule &lt;b&gt;first&lt;/b&gt;</span>')
    expect(html).toContain('title="Try a rule &lt;b&gt;first&lt;/b&gt;"')
    expect(renderToStaticMarkup(<ProjectGoalLine goal={undefined} />)).toBe('')
  })

  it('is part of the page\'s header, not only of an empty chat', () => {
    const page = readFileSync(join(import.meta.dir, '..', 'ProjectWorkspace.tsx'), 'utf-8')
    const header = page.slice(page.indexOf('const headerTitle = ('), page.indexOf('const headerActions = ('))
    expect(header).toContain('<ProjectGoalLine goal={goal} />')
    expect(page).toContain('titleRow={headerTitle}')
  })
})
