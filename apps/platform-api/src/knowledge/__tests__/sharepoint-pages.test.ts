/** SRC-14 (#917): what a modern page of SharePoint becomes. No network, no database. */
import { expect, test } from 'bun:test'
import { convertHtml } from '../convert/html.ts'
import { pageHtml } from '../connectors/sharepoint-pages.ts'

const text = (innerHtml: string, type = '#microsoft.graph.textWebPart') => ({ '@odata.type': type, id: 't', innerHtml })
const other = (title: string | undefined, properties: Record<string, unknown> = {}, webPartType = '00000000-0000-4000-a000-000000000001') => ({ '@odata.type': '#microsoft.graph.standardWebPart', id: 'o', webPartType, data: { title, properties } })
const section = (id: string, ...columns: unknown[][]) => ({ id, layout: 'twoColumns', columns: columns.map((webparts, i) => ({ id: String(i + 1), webparts })) })

test('text is taken over and everything else is named, in the order of the page', () => {
  const html = pageHtml({
    title: 'Leave & holidays', name: 'Leave.aspx',
    canvasLayout: {
      // sections and columns come in any order
      horizontalSections: [
        section('2', [text('<p>Ask your manager.</p>', '#oneDrive.textWebPart')]),
        section('1', [text('<h2>Days</h2><p>30 days a year.</p><script>alert(1)</script>')], [other('Image', { altText: 'Plan of the office', captionText: 'Berlin' }, 'd1d91016-032f-456d-98a4-721247c305e8'), other('Weather <now>')]),
      ],
      verticalSection: { webparts: [other(undefined), text('<p>At the side.</p>')] },
    },
  })
  expect(convertHtml(html).markdown.replace(/\n{2,}/g, '\n').trim().split('\n')).toEqual([
    '# Leave & holidays', '## Days', '30 days a year.', '\\[Web part: Image, not included. Plan of the office. Berlin\\]', '\\[Web part: Weather <now>, not included\\]', 'Ask your manager.', '\\[Web part: unknown, not included\\]', 'At the side.',
  ])
})

test('space and lines between others are not worth a word, and an empty page has its title', () => {
  const html = pageHtml({ name: 'Home.aspx', canvasLayout: { horizontalSections: [section('1', [other('Divider', {}, '2161a1c6-db61-4731-b97c-3cdb303f7cbb'), other('Spacer', {}, '8654B779-4886-46d4-8ffb-b5ed960ee986'), text('')])] } })
  expect(html).not.toContain('not included')
  expect(html).toContain('<h1>Home</h1>')
  expect(pageHtml({ title: 'Nothing here' })).toContain('<h1>Nothing here</h1>')
})
