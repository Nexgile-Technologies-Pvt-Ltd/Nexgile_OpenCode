/** A page of Confluence as a file (SRC-4): its title, its body in storage format, and the addresses of the pages it links. */
import { describe, expect, test } from 'bun:test'
import { convertHtml } from '@nexgile/file-readers/html'
import { linkedPages, withPageAddresses } from '../connectors/confluence-pages.ts'
import { storageDocument } from '../connectors/confluence-storage.ts'

const textOf = (html: string) => convertHtml(html).markdown
const table = (...rows: string[]) => [rows[0]!, `|${' --- |'.repeat(rows[0]!.split(/(?<!\\)\|/).length - 2)}`, ...rows.slice(1)].join('\n')
const macro = (name: string, inside = '') => `<ac:structured-macro ac:name="${name}">${inside}</ac:structured-macro>`
const setting = (name: string, value: string) => `<ac:parameter ac:name="${name}">${value}</ac:parameter>`

describe('a page of the REST API (SRC-4)', () => {
  const FEES = '<ri:page ri:content-title="Fees &amp; &uuml;ber &gt; 5" ri:version-at-save="3" />'
  const OTHER = '<ri:page ri:space-key="HB" ri:content-title="Rates" />'
  const addresses: Record<string, string> = { 'Fees & über > 5': 'https://wiki.example/pages/7?a=1&b="2"', Rates: 'https://wiki.example/pages/8' }
  const linked = (storage: string) => textOf(storageDocument('Travel', withPageAddresses(storage, ({ title }) => addresses[title] ?? null)))

  test('its title is the heading, and it is read as storage format although nothing in it says so', () => {
    expect(textOf(storageDocument('Rates & <limits>', '<p>a</p><span /><table><tbody><tr><td /><td>b</td></tr><tr><td>c</td><td>d</td></tr></tbody></table>'))).toBe(`# Rates & <limits>\n\na\n\n${table('|  | b |', '| c | d |')}`)
    expect(storageDocument('A', '<p>b</p>')).toBe(storageDocument('A', '<p>b</p>'))
    expect(textOf(storageDocument('Empty', ''))).toBe('# Empty')
  })

  test('the pages its links and macros name, each once, and none that stands in a code block', () => {
    expect(linkedPages(`<ac:link>${FEES}</ac:link>${macro('include', setting('', `<ac:link>${OTHER}</ac:link>`))}<ac:link>${FEES}</ac:link><ri:page /><ri:pages ri:content-title="x" />`)).toEqual([
      { space: null, title: 'Fees & über > 5' },
      { space: 'HB', title: 'Rates' },
    ])
    expect(linkedPages(macro('code', `<ac:plain-text-body><![CDATA[${OTHER}]]></ac:plain-text-body>`))).toEqual([])
  })

  test('an "include" macro links the page whose text it does not copy; so does a link; without an address only the title is there', () => {
    expect(linked(`<p>${macro('include', setting('', `<ac:link>${OTHER}</ac:link>`))}</p>`)).toBe('# Travel\n\n[Confluence macro: include, not included] ([Rates](https://wiki.example/pages/8))')
    expect(linked(macro('excerpt-include', setting('', `<ac:link>${FEES}</ac:link>`) + setting('nopanel', 'true')))).toBe('# Travel\n[Confluence macro: excerpt-include, not included] ([Fees & über > 5](https://wiki.example/pages/7?a=1&b=%222%22))')
    expect(linked(`<p>See <ac:link ac:anchor="x">${OTHER}<ac:link-body>the <em>rates</em></ac:link-body></ac:link> and <ac:link><ri:page ri:content-title="Gone" /></ac:link>.</p>`)).toBe('# Travel\n\nSee [the _rates_](https://wiki.example/pages/8) and Gone.')
  })

  test('a title with `&`, `/` or `%` in its address leads where the address leads', () => {
    for (const address of ['https://wiki.example/pages/8/R%26D+costs', 'https://wiki.example/pages/8/a%2Fb%3Fc%23d', 'https://wiki.example/pages/8/100%25+more', 'https://wiki.example/pages/8/a%2526b', 'https://wiki.example/%E6%97%A5/R%26D']) {
      const text = textOf(withPageAddresses(`<p><ac:link>${OTHER}</ac:link></p>`, () => address))
      expect([address, new URL(/\((.*)\)/.exec(text)![1]!).href]).toEqual([address, address])
    }
  })

  test('code keeps the tags in it, and a tag that is no web address becomes no link', () => {
    expect(linked(macro('code', `<ac:plain-text-body><![CDATA[${OTHER} & <b>]]></ac:plain-text-body>`))).toBe(`# Travel\n\n\`\`\`\n${OTHER} & <b>\n\`\`\``)
    expect(textOf(withPageAddresses(`<p><ac:link>${OTHER}</ac:link></p>`, () => 'javascript:alert(1)'))).toBe('Rates')
  })

  test('a very large page with many links takes a moment', () => {
    const page = `<p>word</p><ac:link>${OTHER}</ac:link>`.repeat(40_000)
    const started = performance.now()
    expect(linkedPages(page)).toEqual([{ space: 'HB', title: 'Rates' }])
    expect(withPageAddresses(page, () => 'https://wiki.example/pages/8').length).toBe(page.length + 40_000 * ' data-href="https://wiki.example/pages/8"'.length)
    expect(withPageAddresses('<ri:page "'.repeat(50_000), () => null).length).toBe(500_000)
    expect(performance.now() - started).toBeLessThan(5_000)
  })
})
