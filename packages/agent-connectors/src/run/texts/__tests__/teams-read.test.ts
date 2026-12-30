/** Messages of Teams as people read them (#2136). The HTML is as Microsoft documents and sends it. */
import { describe, expect, test } from 'bun:test'
import { readTeams, type TeamsAttachment, type TeamsMention } from '../teams-read.ts'

const read = (content: string, attachments: TeamsAttachment[] = [], mentions: TeamsMention[] = []) => readTeams({ contentType: 'html', content }, attachments, mentions)
const text = (content: string, attachments: TeamsAttachment[] = []): string => read(content, attachments).text
const card = (content: unknown, contentType = 'application/vnd.microsoft.card.adaptive', name?: string): TeamsAttachment => ({ id: 'c', contentType, content: typeof content === 'string' ? content : JSON.stringify(content), name: name ?? null })

test('names stand where somebody is mentioned, and who it was stands beside the text', () => {
  const mentions: TeamsMention[] = [
    { id: 0, mentionText: 'Mia Member', mentioned: { user: { id: 'u1', displayName: 'Mia Member' } } },
    { id: 1, mentionText: 'General', mentioned: { conversation: { id: '19:a@thread.tacv2', displayName: 'General', conversationIdentityType: 'channel' } } },
    { id: 2, mentionText: 'Lamps', mentioned: { conversation: { id: 't1', displayName: 'Lamps', conversationIdentityType: 'team' } } },
    { id: 3, mentionText: 'Everyone', mentioned: { conversation: { id: '19:b', displayName: null, conversationIdentityType: 'chat' } } },
    { id: 4, mentionText: 'Helper', mentioned: { application: { id: 'b1', displayName: 'Helper' } } },
    { id: 5, mentionText: 'Buyers', mentioned: { tag: { id: 'g1', displayName: 'Buyers' } } },
    { id: 6, mentionText: null, mentioned: null as never },
  ]
  const said = read('<p>Hello <at id="0">Mia Member</at>, ask <at id="1">General</at>.</p>', [], mentions)
  expect(said.text).toBe('Hello @Mia Member, ask @General.')
  expect(said.mentions).toEqual([
    { name: 'Mia Member', kind: 'person', id: 'u1' }, { name: 'General', kind: 'channel', id: '19:a@thread.tacv2' }, { name: 'Lamps', kind: 'team', id: 't1' },
    { name: 'Everyone', kind: 'everybody', id: '19:b' }, { name: 'Helper', kind: 'bot', id: 'b1' }, { name: 'Buyers', kind: 'tag', id: 'g1' },
  ])
})

describe('the text', () => {
  test.each<[string, string, string]>([
    ['nothing', '', ''],
    ['a line without letters', '<p>&nbsp;</p>', ''],
    ['bold, a link and a picture of a face', '<p><strong>Now</strong>: <a href="https://x.test/a">the list</a> <emoji id="smile" alt="😀" title="Smile"></emoji></p>', '**Now**: [the list](https://x.test/a) 😀'],
    ['a table', '<table><tbody><tr><td><strong>Item</strong></td><td>Plan</td></tr><tr><td>Rent</td><td>1|2</td></tr></tbody></table>', '| **Item** | Plan |\n| --- | --- |\n| Rent | 1\\|2 |'],
    ['a table inside of a table', '<table><tr><td>a<table><tr><td>b</td></tr></table></td></tr></table>', '| a<br>b |\n| --- |'],
    ['a table without a row', '<table></table>', ''],
    ['three languages', '<div>Die Rechnung ist da. <span>La facture est là.</span> الفاتورة هنا</div>', 'Die Rechnung ist da. La facture est là. الفاتورة هنا'],
    ['only a picture', '<p><img alt="image" src="https://graph.microsoft.com/v1.0/teams/t/channels/c/messages/1/hostedContents/aWQ9/$value"></p>', '(picture)'],
    ['a sticker', '<p><img src="https://media.example.test/x.gif" alt="Funny cat" itemtype="http://schema.skype.com/Giphy"></p>', '(sticker: Funny cat)'],
    ['what a program wrote about the channel', '<systemEventMessage/>', ''],
    ['what nobody sees', '<style>p { color: red }</style><script>alert(1)</script><p>Yes</p>', 'Yes'],
    ['tags in capital letters', '<DIV>One</DIV><DIV>Two</DIV>', 'One\n\nTwo'],
  ])('%s', (_, html, wanted) => {
    expect(text(html)).toBe(wanted)
  })
  test('the pictures that lie at Teams have their numbers', () => {
    expect(read('<p><img src="https://graph.microsoft.com/v1.0/chats/c/messages/1/hostedContents/aWQ9/$value"><img src="https://x.test/b.png"></p>').pictures).toEqual(['aWQ9'])
  })
  test('a message without marks stays as it was typed', () => {
    expect(readTeams({ contentType: 'text', content: ' 2 < 3 *and* <b> ' }).text).toBe('2 < 3 *and* <b>')
    expect(readTeams(null)).toEqual({ text: '', files: [], mentions: [], pictures: [] })
  })
  test('signs that would be a mark in Markdown are none', () => {
    expect(text('<p># not a heading, 2 * 3 * 4 [a](b)</p>')).not.toMatch(/^# /)
  })
})

describe('what is attached', () => {
  test('files are named beside the text, with their address, also without a name', () => {
    const file = (contentUrl: string, name: string | null): TeamsAttachment => ({ id: name ?? 'x', contentType: 'reference', contentUrl, name })
    const said = read('<p>Here</p><attachment id="list.xlsx"></attachment>', [file('https://fabrikam.sharepoint.test/sites/F/list.xlsx', 'list.xlsx'), file('https://fabrikam.sharepoint.test/sites/F/open%20bills.pdf?web=1', null)])
    expect(said).toMatchObject({ text: 'Here', files: [{ name: 'list.xlsx', address: 'https://fabrikam.sharepoint.test/sites/F/list.xlsx' }, { name: 'open bills.pdf', address: 'https://fabrikam.sharepoint.test/sites/F/open%20bills.pdf?web=1' }] })
  })
  test('a quoted message stands before the answer to it, with who said it', () => {
    const quoted: TeamsAttachment = { id: 'a', contentType: 'messageReference', content: JSON.stringify({ messageId: '1', messagePreview: 'Who has the list?', messageSender: { user: { displayName: 'Eddie Editor' } } }) }
    expect(text('<attachment id="a"></attachment><p>I do</p>', [quoted])).toBe('> Eddie Editor: Who has the list?\n\nI do')
    const passed: TeamsAttachment = { id: 'a', contentType: 'forwardedMessageReference', content: JSON.stringify({ originalMessageContent: '<p>The <b>price</b> is 5</p>', originalMessageSender: { user: { displayName: 'Mia Member' } } }) }
    expect(text('<attachment id="a"></attachment>', [passed])).toBe('> Mia Member: The price is 5')
  })
  test('a card is told as people read it: its words and its facts, without its buttons and without what it hides', () => {
    const body = [{ type: 'TextBlock', text: '**Build** failed' }, { type: 'TextBlock', text: 'secret', isVisible: false }, { type: 'FactSet', facts: [{ title: 'Branch', value: 'main' }] }, { type: 'ColumnSet', columns: [{ items: [{ type: 'TextBlock', text: 'left' }] }] }]
    const said = text('<p>Look</p><attachment id="c"></attachment>', [card({ type: 'AdaptiveCard', body, actions: [{ type: 'Action.OpenUrl', title: 'Open', url: 'https://x.test' }] })])
    for (const one of ['Look', '**Build** failed', 'Branch: main', 'left']) expect(said).toContain(one)
    expect(said).not.toMatch(/secret|Open/)
    expect(text('<attachment id="c"></attachment>', [card({ title: 'Invoice 7', subtitle: 'Late', text: 'Pay it' }, 'application/vnd.microsoft.card.thumbnail')])).toBe('> Invoice 7\n>\n> Late\n>\n> Pay it')
  })
  test.each<[string, TeamsAttachment, string]>([
    ['a card that cannot be read', card('{', undefined, 'Weather'), '(card: Weather)'],
    ['a card with nothing in it', card({}), '(card)'],
    ['a piece of code', { id: 'c', contentType: 'application/vnd.microsoft.card.codesnippet', content: '{"name":"fix.sql"}' }, '(code: fix.sql)'],
  ])('%s is named', (_, one, wanted) => {
    expect(text('<attachment id="c"></attachment>', [one])).toBe(wanted)
  })
  test('a card without a place in the text stands below it, and a place without a card is nothing', () => {
    expect(text('<p>Look</p>', [card({ title: 'Invoice 7' }, 'application/vnd.microsoft.card.hero')])).toBe('Look\n\n> Invoice 7')
    expect(text('<p>Look</p><attachment id="gone"></attachment>')).toBe('Look')
  })
  test('a card of a thousand levels ends the work and not the program', () => {
    let deep: unknown = { text: 'end' }
    for (let at = 0; at < 1_000; at++) deep = { items: [deep] }
    expect(text('<attachment id="c"></attachment>', [card(deep)])).toBe('(card)')
  })
})
