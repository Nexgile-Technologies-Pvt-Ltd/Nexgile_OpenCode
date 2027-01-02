/** An email in the design of an organization: our own form in its colours, and its own HTML. */
import { describe, expect, test } from 'bun:test'
import { contrastOf, readColour, readableOn, WHITE, wordsOn } from '../colours.ts'
import { MAIL_DESIGN_LIMITS, type MailDesign, MailDesignSchema } from '../design.ts'
import { designedMail, drawMail, type DesignedWords } from '../draw.ts'
import { MAIL_PROGRAMS } from '../testing/programs.ts'
import { sampleToDesign, throughFront, wordsToDesign } from '../words.ts'
import { design, LINK, OWN, POINT, words } from './helpers.ts'

const asData = (_: string, { type, data }: { type: string; data: string }) => `data:${type};base64,${data}`
const own = (html: string, more: Partial<MailDesign> = {}): MailDesign => ({ ...design, ...more, html })
const textOf = (html: string) => html.replace(/<style>[\s\S]*?<\/style>|<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim()
const EVIL: DesignedWords = { ...words, title: '<b>&"\'', paragraphs: ['<script>alert(1)</script>\n{{button}}'], facts: [{ label: '<i>', value: '"><img src=x>\ntwo' }], button: { words: '<u>', link: `${LINK}"onclick="x` }, no: { words: '</a><a href="https://other.test">', link: LINK }, who: ['</td></table>'] }
const BOTH: [string, MailDesign][] = [['our form', design], ['an own HTML', own(OWN)]]

for (const [what, one] of BOTH)
  describe(what, () => {
    test('has the words of the package, both ways to answer, who asks and the address in words', () => {
      const html = drawMail(one, words, asData)
      expect(textOf(html)).toContain('Is this price right? Dear Supplier 1, Please check the new price, so that we can order. Price €4,200.00 Order 4711 Yes, it is right No, something is wrong Asked by Price check · Purchasing Only you can open this page, until 2 January 2027. Or open this address: https://agents.northwind.test/answer/finance#0197f0.1.c2VjcmV0')
      expect(html.match(/href="[^"]*"/g)).toEqual([`href="${LINK}.yes"`, `href="${LINK}.no"`, `href="${LINK}"`])
      // the page for whoever writes has no word that a program would load
      expect(html).not.toMatch(/(?:src|href|url\()=?["'(]?(?:https?:)?\/\/(?!agents\.northwind\.test)/)
    })

    test('puts every value in as text, also one that looks like HTML or like a place', () => {
      const html = drawMail(one, EVIL, asData)
      expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;<br>{{button}}')
      expect(html).toContain('&quot;onclick=&quot;x')
      expect(html).toContain('"&gt;&lt;img src=x&gt;<br>two')
      expect(html).not.toMatch(/<script|<i>|<u>|other\.test">|<img src=x/)
      const count = (tag: string) => [html.split(new RegExp(`<${tag}[ >]`)).length, html.split(`</${tag}>`).length] as const
      for (const tag of ['table', 'tr', 'td', 'p', 'a', 'div']) expect([tag, count(tag)[0]]).toEqual([tag, count(tag)[1]])
    })

    test('has no button, no address and no empty table when nothing is asked any more', () => {
      const html = drawMail(one, { ...words, facts: [], button: null, no: null, address: null, who: ['Price check'] }, asData)
      expect(html).not.toContain('<a ')
      expect(textOf(html)).toContain('so that we can order. Price check')
    })

    test('keeps the direction of each text by its own letters', () => {
      expect(drawMail(one, { ...words, paragraphs: ['האם המחיר נכון?'] }, asData)).toContain('<p dir="auto" style="margin:0 0 16px">האם המחיר נכון?</p>')
    })

    test('is the same in ten mail programs: nothing of what has to be there gets lost', () => {
      for (const { name, change } of MAIL_PROGRAMS) {
        const shown = change(drawMail(one, words, asData))
        expect([name, shown.match(/href="[^"]*"/g)]).toEqual([name, [`href="${LINK}.yes"`, `href="${LINK}.no"`, `href="${LINK}"`]])
        expect([name, /bgcolor="#1f7a4d"/.test(shown)]).toEqual([name, true])
      }
      expect(MAIL_PROGRAMS).toHaveLength(10)
    })
  })

describe('colours', () => {
  test('the words on the button and on the band can be read on every colour, and a link on white and on the dark ground too', () => {
    for (let red = 0; red <= 255; red += 15) for (let green = 0; green <= 255; green += 15) for (let blue = 0; blue <= 255; blue += 51) {
      const colour = [red, green, blue] as const
      if (contrastOf(wordsOn(colour), colour) < 4.5) throw new Error(`Nothing can be read on ${colour}`)
      for (const ground of [WHITE, readColour('#1f2937')!]) if (contrastOf(readableOn(colour, ground), ground) < 4.5) throw new Error(`A link in ${colour} cannot be read on ${ground}`)
    }
  })
  test('a dark button gets a line around it on a dark screen, and a light one does not need it', () => {
    expect(drawMail({ ...design, colours: { header: '#000000', button: '#101820' } }, words, asData)).toMatch(/\.nx-button\{border:1px solid #/)
    expect(drawMail({ ...design, colours: { header: '#000000', button: '#ffcc00' } }, words, asData)).not.toContain('.nx-button{')
  })
})

describe('an own HTML', () => {
  test('gives its rules only to its own elements: none of them reaches the button, the way to say no or the address', () => {
    const html = drawMail(own(`<style>a{color:#ffffff!important}td{padding:0!important;background:#ffffff}p{font-size:8px!important}.nx-button{background:#ffffff!important}.box{color:#333333}</style><table><tr><td class="box nx-button">${OWN}</td></tr></table>`), words, asData)
    expect(html).toContain('.d-td{padding:0!important;background-color:#ffffff}')
    expect(html).toContain('.c-nx-button{background-color:#ffffff!important}')
    expect(html).toContain('<td class="c-box c-nx-button d-td">')
    expect(html).toContain('<td class="nx-button" align="center" bgcolor="#1f7a4d"')
    expect(html).not.toMatch(/(?:^|[}\s])(?:a|td|p|\.nx-button)\{/m)
  })
  test('a paragraph around the button or the text becomes a box, because a paragraph cannot hold them', () => {
    const html = drawMail(own('<p style="color:#333333">{{text}}</p><h2>{{title}}</h2><p>{{button}}</p>{{no}}{{who}}{{address}}'), words, asData)
    expect(html).toContain('<div style="color:#333333"><p dir="auto"')
    expect(html).toContain('<h2>Is this price right?</h2><div><table role="presentation"')
  })
  test('what is as wide as a computer screen gets narrower on a telephone, also through a class; cells, pictures and what is small stay', () => {
    const html = drawMail(own(`<style>.wrap{width:640px;max-width:600px;color:#333333}.half{width:300px}td.half{width:300px}.small{width:120px}</style>
      <table width="600" style="color:#333333"><tr><td width="400">${OWN}</td></tr></table><div class="wrap" style="width:37.5em">a</div><p class="half small">b</p>
      <table width="100%" style="max-width:560px"><tr><td>c</td></tr></table><table width="600" style="width:100%;max-width:580px"><tr><td>d</td></tr></table><table width="200"><tr><td>e</td></tr></table>`), words, asData)
    expect(html).toContain('<table width="600" class="nx-w600" style="color:#333333;max-width:100%">')
    expect(html).toContain('@media (max-width:640px){.nx-w600{width:100%!important}}')
    // also when the width beside the text is a strong one, and when it stands in a table
    const strong = drawMail(own('<table width="600"><tr><td><table style="width: 560px !important"><tr><td>{{text}}{{button}}{{no}}{{who}}{{address}}</td></tr></table></td></tr></table>'), words, asData)
    expect(strong).toContain('<table class="nx-w560" style="width:560px;max-width:100%">')
    expect(strong).toContain('@media (max-width:640px){.nx-w600{width:100%!important}}\n@media (max-width:600px){.nx-w560{width:100%!important}}')
    expect(html).toContain('<td width="400" class="d-td">')
    expect(html).toContain('.c-wrap{color:#333333;width:600px;max-width:100%}\n@media (max-width:640px){.c-wrap{width:100%!important}}')
    expect(html).toContain('<div class="c-wrap nx-w600" style="width:600px;max-width:100%">')
    expect(html).toContain('.c-half{width:300px;max-width:100%}')
    expect(html).toContain('td.c-half{width:300px}'.replace('td', '.d-td'))
    expect(html).toContain('.c-small{width:120px}')
    expect(html).toContain('<table width="100%" style="max-width:560px">')
    expect(html).toContain('<table width="600" style="width:100%;max-width:580px">')
    expect(html).toContain('<table width="200">')
  })
  test('has the logo, the header and the footer of the language where it wants them', () => {
    const html = drawMail(own(`<img src="logo.png" width="200" style="border-radius:4px"> {{logo}} {{header}} ${OWN} {{footer}}`), { ...words, language: 'de' }, asData)
    expect(html).toContain(`<img src="data:image/png;base64,${POINT}" alt="Northwind" width="200"`)
    expect(html).toContain(`<img src="data:image/png;base64,${POINT}" alt="Northwind" width="40"`)
    expect(html).toContain('Northwind Einkauf')
    expect(html).toContain('Northwind GmbH')
  })
  test('without a word about dark screens it says that it is made for light ones', () => {
    expect(drawMail(own(OWN), words, asData)).toContain('<meta name="color-scheme" content="light">')
    expect(drawMail(own(`<style>@media (prefers-color-scheme: dark){.a{color:#ffffff;background:#000000}}</style><div class="a">${OWN}</div>`), words, asData)).toContain('<meta name="color-scheme" content="light dark">')
  })
})

describe('the pictures', () => {
  test('stand inside of the email, only those that it shows, and without them their words do', () => {
    const { html, pictures } = designedMail({ ...own(`{{logo}}${OWN}`), pictures: { map: { type: 'image/png', data: POINT, alt: 'The way', width: 100 } } }, words, 'text', (name) => `${name}@mail`)
    expect(html).toContain('src="cid:logo@mail"')
    expect(pictures).toEqual([{ name: 'logo', type: 'image/png', data: POINT }])
    expect(textOf(drawMail(design, words, () => null))).toStartWith('Is this price right? Northwind Northwind Purchasing Is this price right?')
  })
  test('go out of an email that would be too large with them, and the words stay', () => {
    const large = { ...design, logo: { ...design.logo!, data: `iVBORw0KGgo${'A'.repeat(61_989)}` } }
    expect(MailDesignSchema.safeParse(large).success).toBe(true)
    const small = designedMail(large, words, 'text', (name) => name)
    expect(small.pictures).toHaveLength(1)
    expect(small.bytes).toBeLessThan(MAIL_DESIGN_LIMITS.mailBytes)
    const long = designedMail(large, { ...words, paragraphs: ['x'.repeat(30_000)] }, 'x'.repeat(8_000), (name) => name)
    expect(long.pictures).toEqual([])
    expect(long.html).not.toContain('cid:')
    expect(long.bytes).toBeLessThan(MAIL_DESIGN_LIMITS.mailBytes)
  })
})

describe('the format of a design', () => {
  const problemsOf = (change: object) => { const read = MailDesignSchema.safeParse({ ...design, ...change }); return read.success ? [] : read.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`) }
  test('takes a whole one, and names what is wrong', () => {
    expect(problemsOf({ html: OWN, front: 'https://ask.northwind.test/prices', pictures: { map: { type: 'image/png', data: POINT, alt: '', width: 100 } } })).toEqual([])
    expect(problemsOf({ colours: { header: 'green', button: '#1f7a4d' } })).toEqual(['colours.header: Write a colour as #1f7a4d.'])
    expect(problemsOf({ texts: {} })).toEqual(['texts: Write the name of your organization in one language at least.'])
    expect(problemsOf({ logo: { ...design.logo, type: 'image/gif' } })).toEqual(['logo: This file is no picture of the kind that its name says. Take a PNG, a JPEG or a GIF.'])
    expect(problemsOf({ logo: { ...design.logo, data: 'PHN2Zz4=' } })).toHaveLength(1)
    expect(problemsOf({ texts: { en: { header: 'x'.repeat(201), footer: '' } } })).toHaveLength(1)
    expect(problemsOf({ texts: { en: { header: 'x'.repeat(200), footer: 'y'.repeat(1_000) } }, html: 'z'.repeat(40_000) })).toEqual([])
    expect(problemsOf({ html: 'z'.repeat(40_001) })).toHaveLength(1)
    const half = { type: 'image/png' as const, data: `iVBORw0KGgo${'A'.repeat(39_989)}`, alt: '', width: 100 }
    expect(problemsOf({ logo: half, pictures: { map: half } })).toEqual(['logo: The pictures have 60 KB, and there is room for 48. Some mail programs cut off a larger email.'])
    const small = { type: 'image/png' as const, data: POINT, alt: '', width: 20 }
    expect(problemsOf({ pictures: Object.fromEntries(Array.from({ length: 5 }, (_, n) => [`p${n}`, small])) })).toEqual([])
    expect(problemsOf({ pictures: Object.fromEntries(Array.from({ length: 6 }, (_, n) => [`p${n}`, small])) })).toEqual(['pictures: At most 6 pictures, with the logo.'])
  })
  test('a page in front is an address on the internet that names nobody', () => {
    for (const right of ['https://ask.northwind.test/', 'https://ask.northwind.test/prices/new', 'https://ask.northwind.test:8443/a']) expect([right, problemsOf({ front: right })]).toEqual([right, []])
    for (const wrong of ['ask.northwind.test', 'http://ask.northwind.test/', 'javascript:alert(1)', 'https://user:pass@ask.northwind.test/', 'https://ask.northwind.test/?to=1', 'https://ask.northwind.test/#a', 'https://localhost/', 'https://10.0.0.1/', 'https://[::1]/', 'https://intranet/', 'https://ASK.northwind.test/', 'https://ask.northwind.test/a/../b', 'https://ask.northwind.test'])
      expect([wrong, problemsOf({ front: wrong }).length]).toEqual([wrong, 1])
  })
})

describe('the words of the email', () => {
  const at = { now: new Date('2026-12-30T09:00:00Z'), timeZone: 'Europe/Berlin' }
  const links = { open: LINK, yes: `${LINK}.yes`, no: `${LINK}.no` }
  test('the button leads to the page in front, which gets the way to ours behind the #. The no and the address lead to ours', () => {
    const sample = sampleToDesign('en', at)
    const { button, no, address } = wordsToDesign({ ...sample, asks: { ...sample.asks!, links } }, 'https://ask.northwind.test/prices')
    expect(button!.link).toBe(`https://ask.northwind.test/prices#continue=${encodeURIComponent(`${LINK}.yes`)}`)
    expect(new URLSearchParams(new URL(button!.link).hash.slice(1)).get('continue')).toBe(`${LINK}.yes`)
    expect([no!.link, address!.link]).toEqual([`${LINK}.no`, LINK])
    expect(throughFront(null, LINK)).toBe(LINK)
  })
  test('without words of the package the button opens the page with nothing chosen, and a sentence says that a no is possible there', () => {
    const sample = sampleToDesign('de', at)
    const { button, no } = wordsToDesign({ ...sample, asks: { ...sample.asks!, links, button: undefined, no: undefined } }, null)
    expect(button).toEqual({ words: 'Öffnen und antworten', link: LINK })
    expect(no).toEqual({ words: 'Wenn etwas nicht stimmt, können Sie das auf derselben Seite sagen.', link: null })
  })
  test('say what becomes of an answer by email, who asks, until when in the time of the area, and that a program has sent it', () => {
    const rest = ['Asked by Price check · Purchasing', expect.stringContaining('until 4 January 2027 at 10:00 CET'), 'This email was sent by a program.']
    expect(wordsToDesign(sampleToDesign('en', at), null).who).toEqual(['Please answer on the page. Nobody reads a reply to this email.', ...rest])
    expect(wordsToDesign({ ...sampleToDesign('en', at), replyTo: 'service@example.com' }, null).who).toEqual(['Please answer on the page. A reply to this email goes to service@example.com, and does not count as your answer.', ...rest])
    expect(wordsToDesign({ ...sampleToDesign('en', at), asks: null }, null)).toMatchObject({ button: null, no: null, address: null, facts: [], who: ['Asked by Price check · Purchasing', 'This email was sent by a program. Nobody reads a reply to it.'] })
  })
})
