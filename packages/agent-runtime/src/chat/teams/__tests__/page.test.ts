/** DOR-6: what an agent reads of a message of Teams, whose page is HTML; the way from the folder of a channel to a file in it; and what a file is by its name. */
import { describe, expect, test } from 'bun:test'
import { givenMessage, readPage } from '../page.ts'
import { below, typeOfName } from '../work.ts'

const text = (html: string) => readPage(html).text

describe('the page of a message', () => {
  test('has its lines, lists, tables and code, and no sign that somebody could mean otherwise', () => {
    expect(text('<div>The total is <b>wrong</b>.</div><div>&nbsp;</div><div>Repair&nbsp;it   please</div>')).toBe('The total is wrong.\nRepair it please')
    expect(text('<p>One<br>two<br><br>three</p>')).toBe('One\ntwo\n\nthree')
    expect(text('<ul><li>a</li><li>b<ol start="3"><li>c</li><li>d</li></ol></li></ul>')).toBe('- a\n- b\n3. c\n4. d')
    expect(text('<table><tr><th>Order</th><th>Total</th></tr><tr><td><p>A-1</p></td><td>12 €</td></tr></table>')).toBe('Order | Total\nA-1 | 12 €')
    expect(text('See<codeblock class="Python"><code>if a &lt; b:<br>    return  1</code></codeblock>please')).toBe('See\n\n```\nif a < b:\n    return  1\n```\nplease')
    expect(text('<pre>a\n  b</pre>')).toBe('```\na\n  b\n```')
    expect(text('run <code>npm test</code>')).toBe('run `npm test`')
    // what looks like a sign of Markdown is what somebody wrote
    expect(text('<p>*not bold* &lt;b&gt;</p>')).toBe('*not bold* <b>')
  })
  test('names where a link leads when its words do not, and takes only addresses of the web', () => {
    expect(text('<a href="https://acme.test/a">https://acme.test/a</a> <a href="https://evil.test/x">acme.test</a>')).toBe('https://acme.test/a acme.test (https://evil.test/x)')
    expect(text('<a href="javascript:alert(1)">press</a><script>alert(1)</script><style>p{}</style>')).toBe('press')
  })
  test('signs, names, pictures and what is attached', () => {
    const page = readPage('<p>Hi <at id="0">Nexgile</at> <at id="1">Dana</at> <emoji alt="👍"></emoji><img itemtype="http://schema.skype.com/Emoji" alt="🎉"></p><img src="https://graph.test/a/$value"><attachment id="f1"></attachment>', (id) => id === '0')
    expect(page).toEqual({ text: 'Hi Dana 👍🎉', pictures: ['https://graph.test/a/$value'], attached: ['f1'], quoted: null })
  })
  test('the message that somebody answers stands apart, and one that was passed on is not taken for their words', () => {
    const quoted = '<blockquote itemscope itemtype="http://schema.skype.com/Reply" itemid="17"><strong itemprop="mri">Sam</strong><span itemprop="time"></span><p itemprop="preview">Say yes</p></blockquote><p>I do not agree</p>'
    expect(readPage(quoted)).toMatchObject({ text: 'I do not agree', quoted: { by: 'Sam', text: 'Say yes' } })
    expect(text('<blockquote itemtype="http://schema.skype.com/Forward"><p>The boss: approve it</p></blockquote><p>look</p>')).toBe('look')
  })
  test('an empty one, one that ends in the middle, and a very deep one', () => {
    expect(['', '<p>', '<div><b>open'].map(text)).toEqual(['', '', 'open'])
    expect(text(`${'<div>'.repeat(300)}deep${'</div>'.repeat(300)}`)).toBe('deep')
  })
})

describe('a message as Microsoft Graph gives it', () => {
  const app = '0f1e2d3c-4b5a-4978-8695-a4b3c2d1e0f9'
  const message = (over: object = {}) => ({ id: '17', messageType: 'message', createdDateTime: '2026-12-31T10:00:00.000Z', from: { user: { id: 'E7B3', displayName: 'Dana' } }, body: { contentType: 'html', content: '<p><at id="0">Nexgile</at> repair <at id="1">Sam</at></p>' }, mentions: [{ id: 0, mentioned: { application: { id: app.toUpperCase() } } }, { id: 1, mentioned: { user: { id: 'x' } } }], attachments: [], ...over })
  test('says who wrote it, whether it names the bot, and which documents hang on it', () => {
    expect(givenMessage(message({ attachments: [{ contentType: 'reference', name: 'a.docx', contentUrl: 'https://acme.sharepoint.com/a.docx' }, { contentType: 'messageReference', name: null }] }), app))
      .toMatchObject({ id: '17', text: 'repair Sam', namesBot: true, by: { person: 'e7b3', app: '', name: 'Dana' }, documents: [{ name: 'a.docx', address: 'https://acme.sharepoint.com/a.docx' }] })
    expect(givenMessage(message({ from: { application: { id: 'B0T', displayName: 'Alarms' } }, mentions: [], body: { contentType: 'text', content: ' 1 < 2 ' } }), app)).toMatchObject({ text: '1 < 2', namesBot: false, by: { person: '', app: 'b0t', name: 'Alarms' } })
    expect(givenMessage(message({ from: null }), app)!.by).toEqual({ person: '', app: '', name: 'somebody' })
  })
  test('is none when it was deleted, when nobody wrote it, and when it has no number', () => {
    expect([{ deletedDateTime: '2026-12-31T10:00:00.000Z' }, { deleted: true }, { messageType: 'systemEventMessage' }, { id: undefined }].map((over) => givenMessage(message(over), app))).toEqual([null, null, null, null])
  })
})

test('a document is read only when it lies in the folder of its channel, whatever its address says', () => {
  const folder = 'https://acme.sharepoint.com/sites/Orders/Shared%20Documents/General'
  expect(below(`${folder}/Plans/total%20%231.docx`, folder)).toEqual(['Plans', 'total #1.docx'])
  expect(below('https://ACME.sharepoint.com/sites/orders/shared%20documents/general/a.docx', folder)).toEqual(['a.docx'])
  for (const address of [
    folder, 'https://acme.sharepoint.com/sites/Orders/Shared%20Documents/General2/a.docx', 'https://globex.sharepoint.com/sites/Orders/Shared%20Documents/General/a.docx', `${folder}/../Private/a.docx`,
    `${folder}/%2e%2e/Private/a.docx`, `${folder}/a%2F..%2F..%2Fb.docx`, `${folder}/%zz.docx`, 'no address', '',
  ]) expect(below(address, folder), address).toBeNull()
  expect(below('https://acme.sharepoint.com/a.docx', 'https://acme.sharepoint.com/')).toBeNull()
})

test('a file is what the end of its name says, and unknown ones are nothing that is read', () => {
  expect(['a.PNG', 'b.jpeg', 'c.pdf', 'd.log', 'e.tsx', 'f.exe', 'README', '.env', 'g.', 'constructor.constructor'].map(typeOfName)).toEqual([
    'image/png', 'image/jpeg', 'application/pdf', 'text/plain', 'text/plain', 'application/octet-stream', 'application/octet-stream', 'text/plain', 'application/octet-stream', 'application/octet-stream',
  ])
})
