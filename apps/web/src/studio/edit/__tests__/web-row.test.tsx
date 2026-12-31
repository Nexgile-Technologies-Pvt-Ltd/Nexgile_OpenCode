/** What an agent may do on the web, as switches among its tools (CNX-10, APP-4): what stands there, and what a press does to the files. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { isError } from '@nexgile/agent-picture'
import { checkPackage } from '@nexgile/agent-spec/check'
import { edit, rightOf, type Command } from '@nexgile/agent-spec/edit'
import { lookAt, readPackage, type PackageFiles } from '@nexgile/agent-spec/files'
import type { Json } from '@nexgile/agent-spec/schema'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { ThingForm } from '../ThingForm'
import type { Editing } from '../use-editing'
import { giveWeb, takeWeb, webToolsOf, type WebTool } from '../web-tools'
import { example } from './examples'

setupI18n()
const AGENT = 'letter-reader'
const READER = `agents/${AGENT}.yaml`
const refund = example('refund')
const WORDS = {
  connection: 'The web', answers: 'Answers from the web', press: 'News, pictures and videos', search: 'Search the web', page: 'Read a page of the web', ask_web: 'Ask Perplexity',
  news: 'Search the news', pictures: 'Search pictures', videos: 'Search videos', browse: 'Open a page in a browser',
}
const DAY = '2026-12-29'
const after = (files: PackageFiles, commands: readonly Command[]): PackageFiles =>
  commands.reduce((now, command) => {
    const done = edit(now, command)
    if (!done.ok) throw new Error(`${JSON.stringify(command)}: ${done.problem.message}`)
    return done.files
  }, files)
const give = (files: PackageFiles, tool: WebTool, agent = AGENT) => after(files, giveWeb(files, agent, tool, WORDS, DAY))
const take = (files: PackageFiles, tool: WebTool, agent = AGENT) => after(files, takeWeb(agent, webToolsOf(files, agent)[tool]))
const valueOf = (files: PackageFiles, path: string) => lookAt(files, path)?.value as Record<string, Json>
const mistakes = (files: PackageFiles) => checkPackage(files).findings.filter(isError).map(({ code, file }) => `${code} ${file}`)
const textOf = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/[\s  ]+/g, ' ')
const formOf = (files: PackageFiles, more: Partial<Editing> = {}, file = READER) => {
  const editing = { files, model: readPackage(files).package.model, findings: checkPackage(files).findings, isLocked: false, others: { ask: () => {} }, groupsOn: new Set(['cnx']), run: () => null, ...more } as unknown as Editing
  return renderToStaticMarkup(<I18nextProvider i18n={i18n}><ThingForm editing={editing} file={file} path={[]} title="Letter reader" onOpen={() => {}} onNew={() => {}} onRenamed={() => {}} /></I18nextProvider>)
}
/** The project says fewer sites than the area. */
const narrow = (files: PackageFiles, ...sites: string[]) => after(files, [{ do: 'setField', file: 'connections.yaml', path: ['connections', 'the-web', 'sites'], value: sites }])

/** Its owner has done that on the business map. */
const approved = (files: PackageFiles, ...reads: string[]) => after(files, reads.map((id) => ({ do: 'setField', file: `ontology/reads/${id}.yaml`, path: ['state'], value: 'approved' })))

describe('the rows', () => {
  test('stand among the tools, off, before what an agent writes and calculates', () => {
    const html = formOf(refund, { groupsOn: new Set(['cnx', 'sbx', 'fil']) })
    expect(textOf(html)).toContain('Search the web Only sites that the area allows Read')
    expect(textOf(html)).toContain('Open a page in a browser Reads and clicks on allowed sites, never signs in Read')
    expect(textOf(html)).toContain('Ask Perplexity Answers a question with its sources, as a text from outside Read')
    expect(textOf(html)).toContain('Find news, pictures and videos With Brave Search, only on sites that the area allows Read')
    const places = ['data-field="tools"', 'data-web-search="off"', 'data-web-ask="off"', 'data-web-media="off"', 'data-web-browse="off"', 'data-calculate="off"', 'data-writes="off"'].map((mark) => html.indexOf(mark))
    expect(places.every((place) => place > 0)).toBe(true)
    expect(places).toEqual([...places].sort((a, b) => a - b))
  })

  test('say which sites the project names, and stand for their reads: the list has none of them a second time', () => {
    const files = narrow(give(refund, 'search'), 'post.example.test', 'customs.example.test')
    const html = formOf(files)
    expect(textOf(html)).toContain('Search the web Only: post.example.test and customs.example.test Read')
    expect(html).toMatch(/data-web-search="on".*role="switch" aria-checked="true".*aria-label="Sites: Search the web"/s)
    const tools = html.slice(html.indexOf('data-field="tools"'), html.indexOf('data-web-search'))
    expect(tools).not.toContain('value="read:search-web" selected')
    expect(html).not.toContain('data-field="tools.1"')
    expect(html).toContain('data-field="tools.0"')
    expect(textOf(formOf(narrow(files, ...Array.from({ length: 12 }, (_, n) => `s${n}.example.test`))))).toContain('Only: s0.example.test, s1.example.test, s2.example.test, and 9 more')
  })

  test('an agent with nothing but these has no line that says it has no tool, and one without any has it', () => {
    const empty = after(refund, [{ do: 'setField', file: READER, path: ['tools'], value: [] }])
    expect(textOf(formOf(empty))).toContain('Nothing yet')
    const html = formOf(give(empty, 'browse'))
    expect(html).not.toContain('data-field="tools.0"')
    expect(textOf(html)).not.toContain('Nothing yet')
  })

  test('are offered only where the group is on, and what the package has shows in any case', () => {
    expect(formOf(refund, { groupsOn: new Set() })).not.toMatch(/data-web-/)
    const html = formOf(give(refund, 'browse'), { groupsOn: new Set() })
    expect(html).toContain('data-web-browse="on"')
    expect(html).not.toContain('data-web-search')
  })

  test('are shut off while nothing can be changed, and stand in no other form', () => {
    expect(formOf(give(refund, 'search'), { isLocked: true })).toMatch(/role="switch" aria-checked="true"[^>]*disabled=""/)
    expect(formOf(refund, {}, 'workflows/refund.yaml')).not.toMatch(/data-web-/)
  })
})

describe('switched on', () => {
  test('the search brings the connection, both reads, the tools and their policy, and only its owner has to approve it', () => {
    const files = give(refund, 'search')
    expect(mistakes(refund)).toEqual([])
    expect(mistakes(files)).toEqual(['READ_NOT_APPROVED ontology/reads/read-page.yaml', 'READ_NOT_APPROVED ontology/reads/search-web.yaml'])
    expect(textOf(formOf(files))).toMatch(/Search the web Only sites that the area allows Read Sites The read &quot;read-page&quot; [^.]+\./)
    expect(mistakes(approved(files, 'read-page', 'search-web'))).toEqual([])
    expect(textOf(formOf(approved(files, 'read-page', 'search-web')))).not.toContain('The read &quot;')
    expect((valueOf(files, 'connections.yaml').connections as Record<string, Json>)['the-web']).toEqual({ kind: 'web', title: 'The web', access: 'itself' })
    const before = valueOf(refund, READER).tools as string[]
    expect(valueOf(files, READER).tools).toEqual([...before, 'read:search-web', 'read:read-page'])
    expect(valueOf(files, 'ontology/reads/search-web.yaml')).toMatchObject({ title: 'Search the web', connection: 'the-web', call: { search: '${input.words}', limit: 5 }, state: 'draft', valid: { from: DAY, until: null } })
    expect(valueOf(files, 'ontology/reads/read-page.yaml')).toMatchObject({ call: { page: '${input.address}', about: '${input.question}', limit: 8 } })
    for (const id of ['search-web', 'read-page']) expect(rightOf(files, { part: 'agents', id: AGENT }, id)).toBe('allowed')
    // a policy that is there already is not written a second time
    expect(webToolsOf(files, AGENT).search).toMatchObject({ isOn: true, goesTo: [{ connection: 'the-web', sites: null }] })
    expect(giveWeb(files, AGENT, 'search', WORDS, DAY)).toEqual([])
  })

  test('the browser goes the same way as the search, and brings only its own read', () => {
    const files = give(give(refund, 'search'), 'browse')
    expect(mistakes(approved(files, 'read-page', 'search-web', 'use-browser'))).toEqual([])
    expect(Object.keys(valueOf(files, 'connections.yaml').connections as object).filter((name) => name.startsWith('the-web'))).toEqual(['the-web'])
    expect((valueOf(files, READER).tools as string[]).slice(-3)).toEqual(['read:search-web', 'read:read-page', 'read:use-browser'])
    expect(valueOf(files, 'ontology/reads/use-browser.yaml')).toMatchObject({ call: { browse: '${input.address}', steps: '${input.steps}' } })
  })

  test('what the package has already is used, whatever it is called, also by a second agent', () => {
    const own = example('opening-hours')
    const without = after(own, [{ do: 'setField', file: 'agents/customs-help.yaml', path: ['tools'], value: [] }])
    const commands = giveWeb(without, 'customs-help', 'search', WORDS, DAY)
    expect(commands.map((command) => command.do)).toEqual(['setField', 'setField'])
    expect(valueOf(after(without, commands), 'agents/customs-help.yaml').tools).toEqual(['read:search-web', 'read:read-page'])
  })

  test('of two connections to the web, the one with which the agent works already counts, and of two reads its own', () => {
    const both = after(give(refund, 'search'), [
      { do: 'addThing', part: 'connections', id: 'another-web', value: { kind: 'web', title: 'Another web', access: 'itself' } },
      { do: 'addThing', part: 'reads', id: 'a-search', value: { ...valueOf(give(refund, 'search'), 'ontology/reads/search-web.yaml'), connection: 'another-web' } },
      { do: 'addThing', part: 'reads', id: 'a-page', value: { ...valueOf(give(refund, 'search'), 'ontology/reads/read-page.yaml'), connection: 'another-web' } },
      { do: 'addThing', part: 'reads', id: 'b-page', value: { ...valueOf(give(refund, 'search'), 'ontology/reads/read-page.yaml'), connection: 'another-web' } },
    ])
    const [own, other] = [both, after(both, [{ do: 'setField', file: READER, path: ['tools'], value: ['read:b-page'] }])]
    // it has a search of the first one, so the browser goes there too, although the other stands before it in the files
    expect(giveWeb(own, AGENT, 'browse', WORDS, DAY)).toMatchObject([{ do: 'addThing', id: 'use-browser', value: { connection: 'the-web' } }, { do: 'setField', value: 'read:use-browser' }, { do: 'allow', id: 'use-browser' }])
    expect(valueOf(give(other, 'search'), READER).tools).toEqual(['read:b-page', 'read:a-search'])
    expect(giveWeb(other, AGENT, 'browse', WORDS, DAY)).toMatchObject([{ value: { connection: 'another-web' } }, { do: 'setField' }, { do: 'allow' }])
    const searches = after(both, [{ do: 'setField', file: READER, path: ['tools'], value: ['read:search-web'] }])
    expect(valueOf(give(searches, 'search'), READER).tools).toEqual(['read:search-web', 'read:read-page'])
  })

  test('each answer has so many pages at most, as the read says it too, and nothing says more', () => {
    const files = give(give(refund, 'search'), 'browse')
    expect(valueOf(files, 'ontology/reads/search-web.yaml').output).toMatchObject({ type: 'array', maxItems: 5 })
    expect(valueOf(files, 'ontology/reads/read-page.yaml').output).toMatchObject({ type: 'array', maxItems: 8 })
    expect(valueOf(files, 'ontology/reads/use-browser.yaml').output).not.toHaveProperty('maxItems')
  })

  test('names that are taken by something else stay with it', () => {
    const files = after(refund, [
      { do: 'addThing', part: 'connections', id: 'the-web', value: { kind: 'http', title: 'Another web' } },
      { do: 'addThing', part: 'reads', id: 'search-web', value: { title: 'Mine', connection: 'the-web', call: { method: 'GET', path: '/x' }, input: { type: 'object', properties: {} }, output: { type: 'object', properties: {} } } },
    ])
    const done = give(files, 'search')
    expect(valueOf(done, READER).tools).toEqual([...(valueOf(refund, READER).tools as string[]), 'read:search-web-2', 'read:read-page'])
    expect(valueOf(done, 'ontology/reads/search-web-2.yaml').connection).toBe('the-web-2')
    expect(valueOf(done, 'ontology/reads/search-web.yaml').title).toBe('Mine')
  })

  test('a policy that forbids it stays, and the page goes on to say so', () => {
    const files = new Map(refund)
    files.set('policies/no-web.cedar', new TextEncoder().encode('forbid (principal, action == Action::"search-web", resource);\n'))
    const done = give(files, 'search')
    expect(rightOf(done, { part: 'agents', id: AGENT }, 'search-web')).toBe('forbidden')
    expect(rightOf(done, { part: 'agents', id: AGENT }, 'read-page')).toBe('allowed')
  })

  test('an agent whose list of tools is missing gets one', () => {
    const files = after(refund, [{ do: 'setField', file: READER, path: ['tools'] }])
    expect(valueOf(give(files, 'browse'), READER).tools).toEqual(['read:use-browser'])
  })
})

test('switched off, the agent has it no more, and the rest of its tools and of the package stays', () => {
  const both = give(give(refund, 'search'), 'browse')
  const files = take(both, 'search')
  expect(valueOf(files, READER).tools).toEqual([...(valueOf(refund, READER).tools as string[]), 'read:use-browser'])
  expect(files.has('ontology/reads/search-web.yaml')).toBe(true)
  expect(webToolsOf(files, AGENT)).toMatchObject({ search: { isOn: false, has: [] }, browse: { isOn: true } })
  // on again finds the same ones
  expect(valueOf(give(files, 'search'), READER).tools).toEqual([...(valueOf(files, READER).tools as string[]), 'read:search-web', 'read:read-page'])
})

test('an agent that only reads pages has no search: its read stands in the list', () => {
  const files = after(give(refund, 'search'), [{ do: 'setField', file: READER, path: ['tools', 1] }])
  expect(webToolsOf(files, AGENT).search).toEqual({ isOn: false, has: [], goesTo: [] })
  expect(formOf(files)).toContain('data-field="tools.1"')
})

test('half a file is no reason to fall over', () => {
  for (const tools of ['read:search-web', 7, { a: 1 }, [null, 3, 'read:gone', 'nonsense']] as Json[]) {
    const files = after(give(refund, 'search'), [{ do: 'setField', file: READER, path: ['tools'], value: tools }])
    expect(webToolsOf(files, AGENT).search.isOn).toBe(false)
    expect(formOf(files)).toContain('data-web-search="off"')
  }
})

describe('a question to Perplexity, and news, pictures and videos', () => {
  const MEDIA = ['search-news', 'search-pictures', 'search-videos']
  const connectionsOf = (files: PackageFiles) => valueOf(files, 'connections.yaml').connections as Record<string, Json>

  test('the question brings a connection of its own and one read, which the checks take as it is', () => {
    const files = give(refund, 'ask')
    expect(mistakes(files)).toEqual(['READ_NOT_APPROVED ontology/reads/ask-perplexity.yaml'])
    expect(mistakes(approved(files, 'ask-perplexity'))).toEqual([])
    expect(connectionsOf(files).answers).toEqual({ kind: 'web', title: 'Answers from the web', access: 'itself' })
    expect(valueOf(files, 'ontology/reads/ask-perplexity.yaml')).toMatchObject({
      title: 'Ask Perplexity', connection: 'answers', call: { ask_web: '${input.question}', since: '${input.since}' }, input: { required: ['question'] }, state: 'draft',
    })
    expect(valueOf(files, 'ontology/reads/ask-perplexity.yaml').output).not.toHaveProperty('maxItems')
    expect((valueOf(files, READER).tools as string[]).at(-1)).toBe('read:ask-perplexity')
    expect(rightOf(files, { part: 'agents', id: AGENT }, 'ask-perplexity')).toBe('allowed')
    expect(webToolsOf(files, AGENT)).toMatchObject({ ask: { isOn: true, goesTo: [{ connection: 'answers', sites: null }] }, search: { isOn: false }, media: { isOn: false }, browse: { isOn: false } })
  })

  test('news, pictures and videos are one switch with three reads, and none of them counts as the search of pages', () => {
    const files = give(refund, 'media')
    expect(mistakes(approved(files, ...MEDIA))).toEqual([])
    expect(connectionsOf(files).press).toEqual({ kind: 'web', title: 'News, pictures and videos', access: 'itself' })
    expect((valueOf(files, READER).tools as string[]).slice(-3)).toEqual(MEDIA.map((id) => `read:${id}`))
    expect(MEDIA.map((id) => (valueOf(files, `ontology/reads/${id}.yaml`).call as Record<string, Json>).finds)).toEqual(['news', 'pictures', 'videos'])
    // a picture has no day, so nobody asks for its age
    expect(valueOf(files, 'ontology/reads/search-pictures.yaml').call).toEqual({ search: '${input.words}', finds: 'pictures', limit: 5 })
    for (const id of MEDIA) expect(valueOf(files, `ontology/reads/${id}.yaml`).output).toMatchObject({ type: 'array', maxItems: 5 })
    expect(webToolsOf(files, AGENT)).toMatchObject({ media: { isOn: true }, search: { isOn: false, has: [] } })
    expect(giveWeb(files, AGENT, 'media', WORDS, DAY)).toEqual([])
    expect(valueOf(take(files, 'media'), READER).tools).toEqual(valueOf(refund, READER).tools)
  })

  test('no service does both, so all four switches in any order never put them on one connection', () => {
    const orders: WebTool[][] = [['search', 'ask', 'media', 'browse'], ['media', 'ask', 'browse', 'search'], ['ask', 'media', 'search', 'browse'], ['browse', 'media', 'search', 'ask'], ['ask', 'search', 'media', 'browse']]
    for (const order of orders) {
      const files = order.reduce((now, tool) => give(now, tool), refund)
      const goes = webToolsOf(files, AGENT)
      const [ask, media] = [goes.ask, goes.media].map(({ goesTo }) => goesTo.map(({ connection }) => connection))
      expect({ order, ask, media }).toEqual({ order, ask: ['answers'], media: ['press'] })
      for (const tool of order) expect(goes[tool].isOn).toBe(true)
      expect(mistakes(approved(files, 'ask-perplexity', ...MEDIA, 'search-web', 'read-page', 'use-browser'))).toEqual([])
      // switched off one after the other, nothing of it is left at the agent
      expect(valueOf(order.reduce((now, tool) => take(now, tool), files), READER).tools).toEqual(valueOf(refund, READER).tools)
    }
  })

  test('the search and the browser stay on the connection for pages, also when the agent got the question last', () => {
    const files = give(give(give(refund, 'search'), 'ask'), 'browse')
    expect(webToolsOf(files, AGENT).browse.goesTo).toEqual([{ connection: 'the-web', sites: null }])
    // where there is only the one for questions, it finds pages too, and nobody has to set up a second one
    expect(webToolsOf(give(give(refund, 'ask'), 'search'), AGENT).search.goesTo).toEqual([{ connection: 'answers', sites: null }])
  })

  test('a project that names fewer sites names them for the new connection too', () => {
    const files = give(narrow(give(refund, 'search'), 'post.example.test'), 'ask')
    expect(connectionsOf(files).answers).toMatchObject({ sites: ['post.example.test'] })
    expect(textOf(formOf(files))).toContain('Ask Perplexity Only: post.example.test Read')
    // and what stands there is a list of its own
    expect(connectionsOf(narrow(files, 'customs.example.test')).answers).toMatchObject({ sites: ['post.example.test'] })
  })

  test('the reads of the example package are known, whatever they are called, and a second agent takes them', () => {
    const own = example('customs-news')
    expect(webToolsOf(own, 'customs-reporter')).toMatchObject({ ask: { isOn: true }, media: { isOn: true }, search: { isOn: false } })
    const without = after(own, [{ do: 'setField', file: 'agents/customs-reporter.yaml', path: ['tools'], value: [] }])
    for (const tool of ['ask', 'media'] as const) expect(giveWeb(without, 'customs-reporter', tool, WORDS, DAY).filter((command) => command.do === 'addThing')).toEqual([])
  })

  test('an agent with only the news has the switch on, and the press takes away just that', () => {
    const files = after(give(refund, 'media'), [{ do: 'setField', file: READER, path: ['tools'], value: ['read:search-news'] }])
    expect(webToolsOf(files, AGENT).media).toMatchObject({ isOn: true, has: [{ index: 0, id: 'search-news' }] })
    expect(valueOf(take(files, 'media'), READER).tools).toEqual([])
  })

  test('a kind that nobody knows is a search like any other for this page, and the check says the rest', () => {
    const files = after(give(refund, 'media'), [{ do: 'setField', file: 'ontology/reads/search-news.yaml', path: ['call', 'finds'], value: 'toString' }, { do: 'setField', file: READER, path: ['tools'], value: ['read:search-news'] }])
    expect(webToolsOf(files, AGENT)).toMatchObject({ search: { isOn: true }, media: { isOn: false } })
  })
})
