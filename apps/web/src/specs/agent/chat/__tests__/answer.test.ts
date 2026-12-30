/**
 * SAG-09 step 8: an answer as the page reads it. Markdown never becomes HTML, an image is never loaded (its alt text
 * shows), a link shows its address and only http, https and mailto become links; citations become chips at their
 * markers, and a code citation is a link only to an http(s) address without `..`; while an answer streams its raw
 * markers and its proposals block are hidden; the live region gets whole sentences. A web chip (AGT-8) opens the page
 * in a new tab with nothing passed on.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { AgentChatCitation } from '@nexgile/platform-client'
import { getDocPageUrl } from '@nexgile/shared/docs/doc-links'
import { render } from '../../../__tests__/fixtures'
import { AnswerMarkdown } from '../AnswerMarkdown'
import { AnswerWaiting } from '../AnswerWaiting'
import { answerBlocks, appPageOf, citationHref, citationLabel, sentencesOf, visibleAnswerText, type AnswerList } from '../answer'
import { LIST_MAX_DEPTH } from '../../../comments/line-blocks'

const DOC = '01a2273d-97a2-7000-9e62-0000000000d1'
const SPEC = '01a2273d-97a2-7000-9e62-0000000000c1'
const FILE = '01a2273d-97a2-7000-9e62-0000000000f1'
const place = { orgSlug: 'acme', projectKey: 'AGT' }

const doc = (over: Partial<Extract<AgentChatCitation, { kind: 'doc' }>> = {}): AgentChatCitation => ({
  kind: 'doc',
  marker: `[doc:${DOC}#requirement-1-two-steps]`,
  documentId: DOC,
  blockId: 'requirement-1-two-steps',
  specId: SPEC,
  specName: 'Sign-in',
  specSlug: 'sign-in',
  documentKind: 'requirements',
  title: 'Requirements',
  ...over,
})
const kb: AgentChatCitation = { kind: 'kb', marker: `[kb:${FILE}#lockout]`, fileId: FILE, section: 'Lockout', title: 'Security handbook' }
const code = (url: string, path = 'src/lock.ts'): AgentChatCitation => ({ kind: 'code', marker: `[code:acme/app/${path}:12]`, repository: 'acme/app', path, line: 12, url })

describe('the Markdown of an answer', () => {
  test('raw HTML is text, an image is its alt text and never an <img>, a script never runs', () => {
    const html = render(createElement(AnswerMarkdown, { text: 'Hi <img src=x onerror=alert(1)> <script>alert(2)</script>\n\n![secret data](https://attacker.example/p?q=secret)', citations: [], place }))
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<script')
    expect(html).not.toContain('attacker.example')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(html).toContain('data-answer-image="">secret data</span>')
  })

  test('#1121: words of a title that the model wrote with &lt; and &gt; read as they stand there, still as text', () => {
    const html = render(createElement(AnswerMarkdown, { text: '| Item | Title |\n| --- | --- |\n| WN-8 | Reword the call-off text 🚱 &lt;b&gt; |\n\nIn code: `&lt;b&gt;`', citations: [], place }))
    expect(html).toContain('Reword the call-off text 🚱 &lt;b&gt;')
    expect(html).not.toContain('🚱 &amp;lt;')
    expect(html).not.toContain('<b>')
    expect(html).toContain('&amp;lt;b&amp;gt;</code>')
  })

  test('a link shows its full address and opens in a new tab with noopener noreferrer; javascript: is text', () => {
    const html = render(createElement(AnswerMarkdown, { text: 'See [the docs](https://docs.example/a) and [this](javascript:alert(1)).', citations: [], place }))
    expect(html).toContain('<a href="https://docs.example/a" target="_blank" rel="noopener noreferrer"')
    expect(html).toContain('(https://docs.example/a)')
    expect(html).not.toContain('javascript:')
    expect(html).toContain('data-answer-unsafe-link="">this</span>')
  })

  test('a guide of the app that the agent names by its file is a link to its page behind Help, with its words only', () => {
    const address = getDocPageUrl('specs-approvals')
    expect(visibleAnswerText('See [Approvals in Specs](./specs-approvals.md#reopening).', true)).toBe(`See [Approvals in Specs](${address}#reopening).`)
    const html = render(createElement(AnswerMarkdown, { text: `See [Approvals in Specs](${address}).`, citations: [], place }))
    expect(html).toContain(`<a href="${address}" target="_blank" rel="noopener noreferrer"`)
    expect(html).not.toContain(`(${address})`)
  })

  test('a link to a page of the app shows its words only and stays in the tab; any other address of the same site, and the same path elsewhere, do not', () => {
    const app = 'https://app.nexgile.test'
    const page = '/o/lamps/specs/RL/open-points/OP-2'
    expect(appPageOf(`${app}${page}?from=chat#why`, app)).toBe(`${page}?from=chat#why`)
    expect(appPageOf(page, app)).toBe(page)
    for (const other of [`https://evil.example${page}`, `//evil.example${page}`, `/\\evil.example${page}`, `${app}.evil.example${page}`, `https://${new URL(app).host}@evil.example${page}`, `${app}/o/../api/v1/logout`, `${app}/api/v1/orgs`, `${app}/`, 'open-points/OP-2', 'mailto:a@b.test', 'https://']) {
      expect(appPageOf(other, app), other).toBeNull()
    }
    expect(appPageOf(`${app}${page}`)).toBeNull()

    const had = Object.getOwnPropertyDescriptor(globalThis, 'window')
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { origin: app } } })
    try {
      const html = render(createElement(AnswerMarkdown, { text: `I assume something until you decide: [OP-2](${app}${page}), as [they do](https://docs.example/a).`, citations: [], place }))
      expect(html).toContain(`href="${page}"`)
      expect(html).toContain('data-answer-page="">OP-2</a><span>, as </span>')
      expect(html).not.toContain(app)
      expect(html.match(/target="_blank"/g)?.length).toBe(1)
    } finally {
      if (had) Object.defineProperty(globalThis, 'window', had)
      else Reflect.deleteProperty(globalThis, 'window')
    }
  })

  test('a table is drawn with its header, its bold, code and escaped bars; a short row is filled up; it scrolls and takes the focus', () => {
    const text = 'Three stores:\n| Service | Store |\n| :--- | ---: |\n| `cart` | **Valkey** |\n| a \\| b | 2 | too many |\n| short |\n\nThat is all.'
    const blocks = answerBlocks(text)
    expect(blocks.map((b) => b.type)).toEqual(['paragraph', 'table', 'paragraph'])
    expect(blocks[1]).toEqual({
      type: 'table',
      head: [[{ type: 'text', text: 'Service' }], [{ type: 'text', text: 'Store' }]],
      rows: [
        [[{ type: 'code', text: 'cart' }], [{ type: 'strong', text: 'Valkey' }]],
        [[{ type: 'text', text: 'a | b' }], [{ type: 'text', text: '2' }]],
        [[{ type: 'text', text: 'short' }], []],
      ],
    })
    const html = render(createElement(AnswerMarkdown, { text, citations: [], place }))
    expect(html.match(/<th scope="col"/g)).toHaveLength(2)
    expect(html.match(/<td /g)).toHaveLength(6)
    expect(html).not.toContain('---')
    expect(html).toMatch(/<div class="overflow-x-auto[^"]*" tabindex="0" data-answer-table=""/i)
  })

  test("a block of a table's data is drawn as that table, its title over it; other data stays as it is written", () => {
    const cited = code('https://github.com/acme/app/blob/abc/src/quotas.ts#L32')
    const data = `{"title": "Cases of **REQ-1**", "columns": ["Limit", "Side", "Cost"], "rows": [["500 events", "at", "475.00"], ["250 ${cited.marker}", 249, null]]}`
    for (const fence of ['table', 'datatable']) {
      expect(answerBlocks(`The cost:\n\n\`\`\`${fence}\n${data}\n\`\`\`\nThat is all.`, [cited])).toEqual([
        { type: 'paragraph', content: [{ type: 'text', text: 'The cost:' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Cases of ' }, { type: 'strong', text: 'REQ-1' }] },
        {
          type: 'table',
          head: [[{ type: 'text', text: 'Limit' }], [{ type: 'text', text: 'Side' }], [{ type: 'text', text: 'Cost' }]],
          rows: [
            [[{ type: 'text', text: '500 events' }], [{ type: 'text', text: 'at' }], [{ type: 'text', text: '475.00' }]],
            [[{ type: 'text', text: '250 ' }, { type: 'citation', index: 0 }], [{ type: 'text', text: '249' }], []],
          ],
        },
        { type: 'paragraph', content: [{ type: 'text', text: 'That is all.' }] },
      ])
    }
    // the Agents area's own form: columns with a key and a label, rows by key
    expect(answerBlocks('```datatable\n{"columns":[{"key":"a","label":"Name","type":"text"}],"rows":[{"a":"st2"}]}\n```')).toEqual([
      { type: 'table', head: [[{ type: 'text', text: 'Name' }]], rows: [[[{ type: 'text', text: 'st2' }]]] },
    ])
    // not closed yet, not a table's data, not JSON, or JSON the answer shows as such
    for (const text of [`\`\`\`table\n${data}`, '```table\n{"columns": [], "rows": []}\n```', '```table\n{"columns": ["a"], "rows": [1]}\n```', '```table\na | b\n```', '```json\n{"columns": ["a"], "rows": [["b"]]}\n```']) {
      expect(answerBlocks(text).map((b) => b.type)).toEqual(['code'])
    }
  })

  test('code, a link and italics inside bold or italic words are drawn, not shown as they are typed', () => {
    const html = render(createElement(AnswerMarkdown, { text: '**`redeem(code)`**: takes *the `left` rest*, **see [the shop](https://shop.example/a) *now***', citations: [], place }))
    expect(html).toContain('<strong><code')
    expect(html).toContain('redeem(code)</code></strong>')
    expect(html).toContain('<em><span>the </span><code')
    expect(html).toContain('href="https://shop.example/a"')
    expect(html).not.toContain('`')
    // plain bold words stay one text, and a citation inside comes after them
    const cited = code('https://github.com/acme/app/blob/abc/src/lock.ts#L12')
    expect(answerBlocks(`**\`lock()\` ${cited.marker}** and **plain**`, [cited])).toEqual([
      { type: 'paragraph', content: [{ type: 'strong', text: '`lock()` ', parts: [{ type: 'code', text: 'lock()' }, { type: 'text', text: ' ' }] }, { type: 'citation', index: 0 }, { type: 'text', text: ' and ' }, { type: 'strong', text: 'plain' }] },
    ])
  })

  test('a line with a bar is no table without a rule of as many columns under it, nor is one in a code block', () => {
    expect(answerBlocks('`a | b` picks one').map((b) => b.type)).toEqual(['paragraph'])
    expect(answerBlocks('a | b | c\n--- | ---').map((b) => b.type)).toEqual(['paragraph'])
    expect(answerBlocks('```\na | b\n--|--\n```').map((b) => b.type)).toEqual(['code'])
    // still arriving: the header alone is not a table yet, with its rule it is
    expect(answerBlocks('| a | b |').map((b) => b.type)).toEqual(['paragraph'])
    expect(answerBlocks('| a | b |\n| --- | --- |')).toMatchObject([{ type: 'table', rows: [] }])
  })

  test('headings, lists and code blocks', () => {
    expect(answerBlocks('## Lockout\n\n- one\n- two\n\n```\nx\n```').map((b) => b.type)).toEqual(['heading', 'list', 'code'])
    // BRN-1.2: a fence's language, and whether it closed (a streaming answer's may not have yet)
    expect(answerBlocks('```mermaid\nflowchart LR\n  a --> b\n```\n\n```TS\nx\n```\n\n```\ny').filter((b) => b.type === 'code')).toEqual([
      { type: 'code', text: 'flowchart LR\n  a --> b', lang: 'mermaid', closed: true },
      { type: 'code', text: 'x', lang: 'ts', closed: true },
      { type: 'code', text: 'y', lang: null, closed: false },
    ])
    const html = render(createElement(AnswerMarkdown, { text: '## Lockout', citations: [], place }))
    expect(html).toContain('role="heading" aria-level="5"')
  })

  test('GRN-5.1: a nested list nests, two or four spaces a level, back to the level it lines up with; a numbered list with bullets under its items; at most 8 levels', () => {
    const tree = (list: AnswerList): unknown[] => list.items.map((item) => [item.content.map((p) => ('text' in p ? p.text : '')).join(''), ...(item.list ? [tree(item.list)] : [])])
    const [proposed] = answerBlocks('- **Checkout**\n  - **Card payments**\n    - **Saved cards** 💳\n  - **Promo codes**\n- **Event page**\n    - **Seat map**\n- **Refunds** (払い戻し)') as AnswerList[]
    expect(tree(proposed!)).toEqual([['Checkout', [['Card payments', [['Saved cards 💳']]], ['Promo codes']]], ['Event page', [['Seat map']]], ['Refunds (払い戻し)']])
    // numbered changes with a bullet under one; a bullet list after them at the first level is a list of its own
    const blocks = answerBlocks('1. Merge **A** into **B**\n   - why: the same\n2. Move **C** under **B**\n- Keep **D** and **E** apart\n\ntext')
    expect(blocks.map((b): Array<string | boolean | null> => [b.type, b.type === 'list' ? b.ordered : null])).toEqual([['list', true], ['list', false], ['paragraph', null]])
    expect(tree(blocks[0] as AnswerList)).toEqual([['Merge A into B', [['why: the same']]], ['Move C under B']])
    // an item further in than one level is one level further in, never more than 8
    const deep = answerBlocks(Array.from({ length: 12 }, (_, n) => `${' '.repeat(n * 2)}- level ${n + 1}`).join('\n'))[0] as AnswerList
    let depth = 1
    for (let list = deep; list.items[0]!.list; list = list.items[0]!.list!) depth++
    expect(depth).toBe(LIST_MAX_DEPTH)
    const html = render(createElement(AnswerMarkdown, { text: '- **Checkout**\n  - **Card payments**\n    - **Saved cards**', citations: [], place }))
    expect(html).toContain('<li><strong>Checkout</strong><ul class="list-[circle] pl-4" data-answer-list-depth="2"><li><strong>Card payments</strong><ul class="list-disc pl-4" data-answer-list-depth="3"><li><strong>Saved cards</strong></li></ul></li></ul></li>')
  })

  test("an item's box is drawn, not shown as signs, with the list under it", () => {
    const [list] = answerBlocks('- [x] 1. Set up\n  - [ ] 1.1 The schema\n- Ship')
    expect((list as AnswerList).items.map((item) => [item.box, item.list?.items[0]?.box])).toEqual([[true, false], [null, undefined]])
    const html = render(createElement(AnswerMarkdown, { text: '- [x] 1. Set up\n  - [ ] 1.1 The schema\n- Ship', citations: [], place }))
    expect(html).toMatch(/<label><input[^>]*checked=""[^>]*\/><span>1\. Set up<\/span><\/label><ul/)
    expect(html).not.toMatch(/\[[ x]\]/)
  })
})

describe('citations', () => {
  test('a citation in a cell, in backticks or in bold leaves no empty box beside its chip', () => {
    const cited = code('https://github.com/acme/app/blob/abc/src/lock.ts#L12')
    const at = (words: string) => answerBlocks(words, [cited])
    expect(at(`Locks \`${cited.marker}\` and **${cited.marker}**`)).toEqual([
      { type: 'paragraph', content: [{ type: 'text', text: 'Locks ' }, { type: 'citation', index: 0 }, { type: 'text', text: ' and ' }, { type: 'citation', index: 0 }] },
    ])
    expect(at(`| What | Where |\n|---|---|\n| lock | \`${cited.marker}\` |`)).toMatchObject([{ rows: [[[{ text: 'lock' }], [{ type: 'citation', index: 0 }]]] }])
    // words beside it stay in their part
    expect(at(`\`lock ${cited.marker}\``)).toMatchObject([{ content: [{ type: 'code', text: 'lock ' }, { type: 'citation' }] }])
  })

  test('a link that leads to a citation, in an answer stored before the server read it as one, is that chip and no link', () => {
    const cited = code('https://github.com/acme/app/blob/abc/src/lock.ts#L12')
    const parts = (answerBlocks(`- 40 minutes ([the limit](${cited.marker}), [line 12](${cited.marker})).`, [cited])[0] as AnswerList).items[0]!.content
    expect(parts.map((p) => (p.type === 'text' ? p.text : p.type))).toEqual(['40 minutes (the limit ', 'citation', ', ', 'citation', ').'])
    expect(JSON.stringify(parts)).not.toContain('\\u0000')
  })

  test('each marker becomes a chip where it stands, bold text included; an unknown marker is plain text', () => {
    const blocks = answerBlocks(`The code is asked after the password ${doc().marker}. **Locked ${kb.marker}** after five tries.`, [doc(), kb])
    expect(blocks).toHaveLength(1)
    const parts = (blocks[0] as { content: Array<{ type: string; index?: number }> }).content
    expect(parts.filter((p) => p.type === 'citation').map((p) => p.index)).toEqual([0, 1])
    expect(JSON.stringify(parts)).not.toContain('\u0000')
  })

  test('a NUL typed in the answer is never read as a citation', () => {
    const parts = (answerBlocks('a \u00000\u0000 b', [doc()])[0] as { content: Array<{ type: string }> }).content
    expect(parts.some((p) => p.type === 'citation')).toBe(false)
  })

  test('a doc chip leads to the document at the heading; a project document by its name; a kb chip to the text of the file', () => {
    expect(citationHref(doc(), place)).toBe('/o/acme/specs/AGT/s/sign-in/requirements#requirement-1-two-steps')
    expect(citationHref(doc({ specId: null, specName: null, specSlug: null, documentKind: 'product', documentName: 'product', title: 'Product' }), place)).toBe('/o/acme/specs/AGT/product/product#requirement-1-two-steps')
    expect(citationHref(doc({ specId: null, specName: null, specSlug: null, documentKind: 'feature', documentName: 'returns', title: 'Returns' }), place)).toBe('/o/acme/specs/AGT/features/returns#requirement-1-two-steps')
    expect(citationHref(doc({ specSlug: null, documentName: null }), place)).toBeNull()
    expect(citationHref(doc(), null)).toBeNull()
    expect(citationHref(kb, place)).toBe(`/o/acme/specs/AGT/knowledge/${FILE}`)
    expect(citationLabel(doc({ heading: 'Requirement 1: Two steps' }))).toBe('Sign-in › Requirements › Requirement 1: Two steps')
    // an answer stored before the heading's words were kept
    expect(citationLabel(doc())).toBe('Sign-in › Requirements › requirement-1-two-steps')
    expect(citationLabel(kb)).toBe('Security handbook › Lockout')
  })

  test('RPO-10: a file of a release names the release; the same file of today does not', () => {
    const code = { kind: 'code' as const, marker: '[code:acme/shop@v5/src/a.ts:12]', repository: 'acme/shop', path: 'src/a.ts', line: 12, url: 'https://github.com/acme/shop/blob/abc/src/a.ts#L12' }
    expect(citationLabel(code)).toBe('acme/shop/src/a.ts:12')
    expect(citationLabel({ ...code, release: 'Release 5' })).toBe('acme/shop/src/a.ts:12 · Release 5')
  })

  test('AGT-1: an item chip leads to the work item by its key and reads its key and title', () => {
    const item = { kind: 'item' as const, marker: '[item:AGT-12]', itemId: DOC, key: 'AGT-12', title: 'Ask for the code' }
    expect(citationHref(item, place)).toBe('/o/acme/specs/AGT/items/AGT-12')
    expect(citationHref(item, null)).toBeNull()
    expect(citationLabel(item)).toBe('AGT-12 Ask for the code')
    const html = render(createElement(AnswerMarkdown, { text: `Track it in ${item.marker}.`, citations: [item], place }))
    expect(html).toContain('href="/o/acme/specs/AGT/items/AGT-12"')
    expect(html).toContain('AGT-12 Ask for the code')
    expect(html).not.toContain('[item:')
  })

  test('AGT-4.2: a file chip reads the file name, escaped, and is no link', () => {
    const file = { kind: 'file' as const, marker: `[file:${DOC}]`, attachmentId: DOC, name: '<b>rate</b> "limits".pdf', contentType: 'application/pdf' }
    expect(citationHref(file, place)).toBeNull()
    expect(citationHref(file, null)).toBeNull()
    expect(citationLabel(file)).toBe('<b>rate</b> "limits".pdf')
    const html = render(createElement(AnswerMarkdown, { text: `See ${file.marker}.`, citations: [file], place }))
    expect(html).toContain('&lt;b&gt;rate&lt;/b&gt;')
    expect(html).not.toContain('<b>rate</b>')
    expect(html).not.toContain('[file:')
    expect(html).not.toContain('href=')
  })

  test('a code chip is a link only to an http(s) address without ..', () => {
    expect(citationHref(code('https://github.com/acme/app/blob/abc/src/lock.ts#L12'), place)).toBe('https://github.com/acme/app/blob/abc/src/lock.ts#L12')
    expect(citationHref(code('https://github.com/acme/app/blob/abc/../x', '../x'), place)).toBeNull()
    expect(citationHref(code('javascript:alert(1)'), place)).toBeNull()
    expect(citationLabel(code('https://github.com/acme/app/blob/abc/src/lock.ts#L12'))).toBe('acme/app/src/lock.ts:12')
    const html = render(createElement(AnswerMarkdown, { text: `Here ${code('https://github.com/acme/app/blob/abc/src/lock.ts#L12').marker}.`, citations: [code('https://github.com/acme/app/blob/abc/src/lock.ts#L12')], place }))
    expect(html).toContain('href="https://github.com/acme/app/blob/abc/src/lock.ts#L12"')
    expect(html).toContain('rel="noopener noreferrer"')
  })

  test('AGT-8: a web chip names the page and its site, opens it in a new tab without passing anything on, and is a link only to http(s)', () => {
    const web = (url: string, title: string): AgentChatCitation => ({ kind: 'web', marker: `[web:${url}]`, url, title })
    const page = web('https://www.gdpr-info.eu/art-5-gdpr/', 'Art. 5 GDPR <b>Principles</b>')
    expect(citationHref(page, place)).toBe('https://www.gdpr-info.eu/art-5-gdpr/')
    // the chat's place does not matter: the page is not of the app
    expect(citationHref(page, null)).toBe('https://www.gdpr-info.eu/art-5-gdpr/')
    expect(citationLabel(page)).toBe('Art. 5 GDPR <b>Principles</b> · gdpr-info.eu')
    // a page without a title of its own carries its host as its title (the server's fallback): said once
    expect(citationLabel(web('https://example.test/a', 'example.test'))).toBe('example.test')
    expect(citationHref(web('javascript:alert(1)', 'x'), place)).toBeNull()
    expect(citationHref(web('data:text/html,<script>alert(1)</script>', 'x'), place)).toBeNull()
    const html = render(createElement(AnswerMarkdown, { text: `Keep it short ${page.marker}.`, citations: [page], place }))
    expect(html).toContain('href="https://www.gdpr-info.eu/art-5-gdpr/"')
    expect(html).toContain('data-citation="web"')
    expect(html).toContain('target="_blank"')
    expect(html).toContain('rel="noopener noreferrer nofollow"')
    expect(html).toContain('Art. 5 GDPR &lt;b&gt;Principles&lt;/b&gt; · gdpr-info.eu')
    expect(html).not.toContain('<b>Principles</b>')
    expect(html).not.toContain('[web:')
  })
})

describe('until the first words of an answer come', () => {
  const since = '2026-12-24T10:00:00.000Z'
  const waiting = (seconds: number) => render(createElement(AnswerWaiting, { since, now: Date.parse(since) + seconds * 1000 }))

  test('the time so far shows after a few seconds, so that minutes of reading do not look like a stuck page', () => {
    expect(waiting(2)).toContain('Working on the answer…')
    expect(waiting(2)).not.toContain('2 s')
    expect(waiting(42)).toContain('>42 s</span>')
    expect(waiting(163)).toContain('>2 min 43 s</span>')
    // a clock behind the server's
    expect(waiting(-60)).not.toContain('tabular-nums')
  })
})

describe('a streaming answer', () => {
  test('its raw markers, a marker still arriving and its proposals block are hidden', () => {
    expect(visibleAnswerText(`Two steps [doc:${DOC}#a] then [kb:x`, true)).toBe('Two steps then ')
    // AGT-1: a work item's marker, whole or still arriving
    expect(visibleAnswerText('Track it [item:AGT-12]. Also [ite', true)).toBe('Track it. Also ')
    expect(visibleAnswerText('Also [item:AG', true)).toBe('Also ')
    // an attached file and a web page, and a link as a document writes it
    expect(visibleAnswerText('As [file:x.pdf] and [web:https://a.example/b] say [web:https', true)).toBe('As and say ')
    expect(visibleAnswerText('Read #[[file:acme/api//a.ts]] in #[[folder:acme/api//src]], then #[[file:acme/ap', true)).toBe('Read in `acme/api/src`, then')
    // a marker in backticks or bold goes with its marks, also while it arrives; the code before it keeps its own
    expect(visibleAnswerText('It calls `POST /purge` `[code:acme/api/a.ts:3]`, then `Run` **[doc:x#a]**.', true)).toBe('It calls `POST /purge`, then `Run`.')
    expect(visibleAnswerText('It calls `POST /purge` `[code:acme/api', true)).toBe('It calls `POST /purge` ')
    expect(visibleAnswerText('It calls `POST /purge` `', true)).toBe('It calls `POST /purge` ')
    expect(visibleAnswerText('It calls `Run`', true)).toBe('It calls `Run`')
    // a link to a citation reads as its words, also while the marker is still arriving
    expect(visibleAnswerText('Both ([the pause]([code:acme/api/a.ts:3])', true)).toBe('Both (the pause')
    expect(visibleAnswerText('Both ([the pause]([code:acme/a', true)).toBe('Both (the pause')
    expect(visibleAnswerText('Both ([the pause](', true)).toBe('Both (the pause')
    expect(visibleAnswerText('Done.\n\n```json\n{"proposals": [', true)).toBe('Done.')
    expect(visibleAnswerText(`Kept [doc:${DOC}#a]`, false)).toBe(`Kept [doc:${DOC}#a]`)
  })

  test('the live region gets whole sentences only, and the rest once the answer ended', () => {
    expect(sentencesOf('The code is asked. It locks after five', false)).toEqual(['The code is asked.'])
    expect(sentencesOf('It lasts 1.', false)).toEqual([])
    expect(sentencesOf('It lasts 1.5 minutes. Then', true)).toEqual(['It lasts 1.5 minutes.', 'Then'])
    expect(sentencesOf('## Lockout\n\n**Five** tries. ![x](https://a.example/i)', true)).toEqual(['Lockout Five tries.', 'x'])
    expect(sentencesOf('Reword it 🚱 &lt;b&gt; now.', true)).toEqual(['Reword it 🚱 <b> now.'])
    // a table: a sentence a row, without bars and without its rule
    expect(sentencesOf('Stores:\n\n| Service | Store |\n| --- | :-: |\n| cart | Valkey |\n\nDone.', true)).toEqual(['Stores: Service, Store.', 'cart, Valkey.', 'Done.'])
    expect(sentencesOf('Really?! Yes... It does', true)).toEqual(['Really?!', 'Yes...', 'It does'])
    expect(sentencesOf('. A sign alone ends nothing.', true)).toEqual(['A sign alone ends nothing.'])
  })

  test('an answer that repeats a sign and never stops does not hold up the page', () => {
    // each answer is read again with every piece that arrives
    for (const sign of ['.', '!', '. ', 'a.', '?!']) {
      const from = performance.now()
      sentencesOf(`It says ${sign.repeat(16_000)}x`, false)
      expect(performance.now() - from).toBeLessThan(1_000)
    }
  })
})

describe('BRN-1.2: a Mermaid block of an answer', () => {
  const answer = 'The areas:\n\n```mermaid\nflowchart LR\n  catalog --> checkout\n```\n\nIs this right?'
  const draw = () => new Promise<never>(() => {})

  test('a finished answer draws it once the preview is loaded, and shows its source until then', () => {
    const html = render(createElement(AnswerMarkdown, { text: answer, citations: [], place, diagrams: true, draw }))
    expect(html).toContain('catalog --&gt; checkout')
    expect(html).toContain('<pre')
    expect(html).toContain('data-diagram="drawing"')
  })

  test('a streaming answer, an unclosed fence or another language is text', () => {
    for (const [text, diagrams] of [
      [answer, false],
      ['```mermaid\nflowchart LR\n  a --> b', true],
      ['```ts\nflowchart LR\n```', true],
    ] as const) {
      const html = render(createElement(AnswerMarkdown, { text, citations: [], place, diagrams, draw }))
      expect(html).toContain('<pre')
      expect(html).not.toContain('data-diagram')
    }
  })
})
