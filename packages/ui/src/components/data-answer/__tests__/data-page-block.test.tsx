/** A kept page in a text (WIS-5): drawn by the host that can ask, named where nobody can, and never asked in the small picture of a text. */
import { describe, expect, it } from 'bun:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { type AskedQuestion, askedBlock, pageBlock } from '@nexgile/shared/databases/answer'
import { Markdown } from '../../markdown/Markdown'
import { DataAnswerActionsContext, DataAskedContext, DataInPictureContext, DataPageContext } from '../actions'

const PAGE = '0197b7a0-0000-7000-8000-0000000000aa'
const Page = ({ pageId, title }: { pageId: string; title: string }) => <p data-asks={pageId}>{title}</p>
const drawn = (text: string, { page = null, isPicture = false }: { page?: typeof Page | null; isPicture?: boolean } = {}) => renderToStaticMarkup(
  <DataInPictureContext.Provider value={isPicture}>
    <DataAnswerActionsContext.Provider value={() => <button type="button">Keep</button>}>
      <DataPageContext.Provider value={page}><Markdown mode="full">{text}</Markdown></DataPageContext.Provider>
    </DataAnswerActionsContext.Provider>
  </DataInPictureContext.Provider>,
)

describe('a kept page in a text', () => {
  it('is drawn by the host, with which one it is and its title as text', () => {
    const html = drawn(`Before\n\n${pageBlock(PAGE, 'Sales <b>now</b>')}\nAfter`, { page: Page })
    expect(html).toContain(`data-asks="${PAGE}"`)
    expect(html).toContain('Sales &lt;b&gt;now&lt;/b&gt;')
    expect(html).toContain('Before')
    expect(html).toContain('After')
  })
  it('says where it can be read when this host cannot ask, and that it is nothing when it is none', () => {
    expect(drawn(pageBlock(PAGE, 'Sales'))).toContain('data-kept-page="none"')
    expect(drawn(pageBlock(PAGE, 'Sales'))).toContain('Sales')
    // it is no mistake that it cannot be asked here
    expect(drawn(pageBlock(PAGE, 'Sales'))).toContain('data-elsewhere')
    const broken = drawn('```data-page\n{"page":"../admin"}\n```', { page: Page })
    expect(broken).toContain('data-kept-page="none"')
    expect(broken).not.toContain('data-asks')
    expect(broken).not.toContain('data-elsewhere')
  })
  it('asks nothing in the small picture of a text, and has nothing to press', () => {
    const html = drawn(`${pageBlock(PAGE, 'Sales')}\n\`\`\`data-answer\n{"src":"/data/answer-0123456789ab.json"}\n\`\`\``, { page: Page, isPicture: true })
    expect(html).toContain('Sales')
    expect(html).not.toContain('data-asks')
    expect(html).not.toContain('<button')
  })
})

describe('a question that a computer asked the company map (USE-2)', () => {
  const ASKED = { id: PAGE, organisation: '0197b7a0-0000-7000-8000-0000000000bb' }
  const Asked = ({ id, organisation }: AskedQuestion) => <p data-asks={`${id} ${organisation}`} />
  const shown = (text: string, { asked = null as typeof Asked | null, isPicture = false } = {}) => renderToStaticMarkup(
    <DataInPictureContext.Provider value={isPicture}><DataAskedContext.Provider value={asked}><Markdown mode="full">{text}</Markdown></DataAskedContext.Provider></DataInPictureContext.Provider>,
  )
  it('is drawn by the host, which has the answer or asks again', () => {
    expect(shown(askedBlock(ASKED), { asked: Asked })).toContain(`data-asks="${ASKED.id} ${ASKED.organisation}"`)
  })
  it('says where nobody can that nothing of it is kept, which is no mistake', () => {
    const html = shown(askedBlock(ASKED))
    expect(html).toContain('data-answer-card="asked"')
    expect(html).toContain('dataAnswer.askedElsewhere')
    expect(html).not.toContain('dataAnswer.notThere')
  })
  it('is nothing when its ids are none, and asks nothing in the small picture of a text', () => {
    expect(shown('```data-answer\n{"asked":"../me","organisation":"x"}\n```', { asked: Asked })).toContain('data-answer-card="wrong"')
    expect(shown(askedBlock(ASKED), { asked: Asked, isPicture: true })).not.toContain('data-asks')
  })
})
