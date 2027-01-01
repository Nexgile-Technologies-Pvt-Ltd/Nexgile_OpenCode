/** The pages about wiki, code, data and look back lead to the part of the guide that is about them (#2301). */
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { KNOWLEDGE_PARTS, KnowledgeGuide } from '../../cloud/KnowledgeGuide'

test('each link opens the guide at its part, in a tab of its own', () => {
  for (const [part, id] of Object.entries(KNOWLEDGE_PARTS)) {
    const html = renderToStaticMarkup(<KnowledgeGuide part={part as keyof typeof KNOWLEDGE_PARTS} />)
    expect(html).toContain(`href="/guides/knowledge#${id}"`)
    expect(html).toContain('target="_blank"')
  }
})
