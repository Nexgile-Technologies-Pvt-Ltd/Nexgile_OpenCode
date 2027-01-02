/** What chats and mails do to a link that somebody sends (QAL, #1865), and the place in a document over a sign-in. */
import { afterEach, describe, expect, test } from 'bun:test'
import { KEPT_HASH_KEY, KEPT_HASH_MAX_AGE_MS, keepHash, withKeptHash } from '../kept-hash'
import { mendAddress } from '../mend-address'
import { inCapitals, MENDED_MAX, mendedAddress } from '../sent-link'

const at = (link: string) => {
  const { pathname, search, hash } = new URL(link, 'https://app.example.test')
  return { pathname, search, hash }
}
/** The address that the app reads for `link`, as the browser writes it. */
const read = (link: string) => mendedAddress(at(link)) ?? `${at(link).pathname}${at(link).search}${at(link).hash}`

const ID = '01a2c19a-0de9-7678-a79f-dc1815e77aab'
const DOC = '/o/acme/specs/SHOP/s/saved-basket/requirements'
const LINKS = [
  '/o/acme/specs/SHOP', DOC, `${DOC}#2.1`, `${DOC}#session-timeout`, `${DOC}?thread=${ID}`, `${DOC}?thread=${ID}#2`, '/o/acme/specs/SHOP/items/SHOP-12', '/o/acme/specs/SHOP/items?view=all&status=backlog,ready',
  '/o/acme/specs/SHOP/items?sheet=item:SHOP-1', `/o/acme/specs/SHOP/knowledge/${ID}`, `/shared/acme/${ID}`, '/o/acme/settings/members', `/o/acme/agents/w/${ID}`,
  `/o/acme/agents/w/${ID}?route=projects%2Fproject%2Fweb-shop`, `/o/acme/agents/w/${ID}?route=projects%2Fproject%2Fweb-shop&thread=thr_7f3a`, `/o/acme/agents/w/${ID}?route=projects%2Fproject%2Fweb-shop&show=goal`,
  `/o/acme/agents/w/${ID}?route=automations%2Fautomation%2F0b1f9a`, `/o/acme/agents/w/${ID}?route=allSessions/session/260102-calm-river`,
]
const SIGNS = ['.', ',', ')', ').', '>', '%3E', '"', '”', '’', "'", '%27', ';', ':', '!', '?', '…', '*', '**', '~', '`', '|', ']', '}', '»', '%20', '%0A', '%0D%0A', '%C2%A0', '%E2%80%8B', '。', '）', '、', '」', '&gt;', '&quot;', '&amp;gt;', '&gt;.']

describe('what stands behind a link', () => {
  for (const link of LINKS) {
    test(`is taken off ${link}`, () => {
      expect(mendedAddress(at(link)), 'a good link stays as it is').toBeNull()
      const wrong = SIGNS.filter(sign => read(`${link}${sign}`) !== link).map(sign => `${sign} ${read(`${link}${sign}`)}`)
      expect(wrong).toEqual([])
    })
  }

  test('stays where a person typed it, or where something is called so', () => {
    for (const link of [
      '/o/acme/specs/search?q=why?', '/o/acme/specs/SHOP/items?q=ready.', '/o/acme/specs/SHOP/items?label=urgent!', '/o/acme/specs/SHOP/uses?name=pay()', '/o/acme/specs/SHOP/database/1?file=a/b.sql.',
      '/o/acme/specs/SHOP/design?part=name:v2.', '/o/acme/specs/SHOP/design/components/Basket.', '/o/acme/agents/new?prompt=Repair%20it.', '/o/acme/agents/new?prompt=Go!', `/o/acme/agents/w/${ID}?route=action%2Fnew-session&input=Repair%20it.`, `/o/acme/agents/w/${ID}?route=action%2Fnew-session%3Finput%3DRepair%2520it.`, '/o/acme/specs/SHOP/history?note=two%20words.',
    ]) expect(mendedAddress(at(link))).toBeNull()
    expect(read('/o/acme/specs/SHOP/design/components/Basket.)')).toBe('/o/acme/specs/SHOP/design/components/Basket.')
    // in the middle it is not at the end
    expect(mendedAddress(at('/o/acme/specs/SHOP/items?status=ready.&view=all'))).toBeNull()
  })

  test('is left alone on every other page, and in the way back after a sign-in', () => {
    for (const link of ['/sign-in?returnTo=%2Fo%2Facme.', '/', '/oauth/consent?request=1.', '/guides/start.', '/invited.']) expect(mendedAddress(at(link))).toBeNull()
  })

  test('is left alone in an address that no page of the app writes, and that takes no time', () => {
    const [start, hash] = [performance.now(), `#${'.'.repeat(300_000)}x`]
    expect(mendedAddress({ pathname: DOC, search: '', hash })).toBeNull()
    expect(performance.now() - start).toBeLessThan(200)
    const longest = `#${'x'.repeat(MENDED_MAX - DOC.length - 2)}`
    expect(mendedAddress({ pathname: DOC, search: '', hash: `${longest}.` })).toBe(`${DOC}${longest}`)
    expect(mendedAddress({ pathname: DOC, search: '', hash: `${longest}x.` })).toBeNull()
  })

  test('a broken percent sign is no reason to fail', () => {
    for (const link of [`${DOC}%`, `${DOC}%E2%80`, '/o/%/specs/SHOP.', `${DOC}?view=%zz.`]) expect(() => mendedAddress(at(link))).not.toThrow()
  })
})

describe('a link of an email with a secret', () => {
  const SECRET = '8Y6j3Wa0EtE_DA3c0WZSHNpeSQW2EXAqw5h1kEBA5E-'
  const WITH_SECRET = [
    '/sign-in#code=12345678', `/invite#token=${SECRET}`, `/guest-invite#token=${SECRET}`, `/setup-step#token=${SECRET}`, `/way-back#token=${SECRET}`, `/unsubscribe#t=u1.${SECRET}.${SECRET}`,
    `/legal/subprocessors/confirm#t=${SECRET}`, `/legal/subprocessors/unsubscribe#t=${SECRET}`, `/o/acme/settings/chat-programs/connect#${SECRET}`,
  ]
  const WITHOUT = [`/answer/acme/${ID}`, `/f/${ID}/${SECRET}`, '/account/notifications', '/account/deputies', '/legal/terms', '/legal/subprocessors', '/p/price-list', '/previews/price-list']
  for (const link of [...WITH_SECRET, ...WITHOUT]) {
    test(`is itself again: ${link.replace(SECRET, '…')}`, () => {
      expect(mendedAddress(at(link)), 'a good link stays as it is').toBeNull()
      const [before, after] = link.split('#') as [string, string?]
      const coded = after === undefined ? [] : [`${before}%23${after}`, `${before}%23${after.replace('=', '%3D')}`, `${before}#${after.replace('=', '%3D')}`, `${before}?utm_source=mail&amp;utm_medium=x#${after}`, `${before}%23${after}).`]
      const wrong = [...SIGNS.map(sign => `${link}${sign}`), ...coded].filter(one => read(one) !== link).map(one => `${one} ${read(one)}`)
      expect(wrong).toEqual([])
    })
  }

  test('and a secret of another link, or none, is no reason to change anything', () => {
    for (const link of ['/invite', '/invite#', '/way-back', '/sign-in', '/sign-in?returnTo=%2Fo%2Facme%23code%3D1', `/invite?x=1#token=${SECRET}`]) expect(mendedAddress(at(link))).toBeNull()
  })
})

describe('signs that were coded on the way', () => {
  test('& # ? and = are themselves again', () => {
    const list = '/o/acme/specs/SHOP/items?view=all&status=backlog,ready'
    expect(read(list.replaceAll('&', '&amp;'))).toBe(list)
    expect(read(list.replaceAll('?', '%3F'))).toBe(list)
    expect(read(list.replaceAll('?', '%3F').replaceAll('=', '%3D').replaceAll('&', '%26'))).toBe(list)
    expect(read(`${DOC}?thread%3D${ID}`)).toBe(`${DOC}?thread=${ID}`)
    expect(read(`${DOC}%232.1`)).toBe(`${DOC}#2.1`)
    expect(read(`${DOC}%3Fthread%3D${ID}%232`)).toBe(`${DOC}?thread=${ID}#2`)
    expect(read(`${DOC}%232.1).`)).toBe(`${DOC}#2.1`)
  })

  test('words for counting visitors go, and nothing else does', () => {
    expect(read(`${DOC}?utm_source=slack&utm_medium=chat#2`)).toBe(`${DOC}#2`)
    expect(read(`${DOC}?thread=${ID}&utm_source=mail&fbclid=abc.`)).toBe(`${DOC}?thread=${ID}`)
    expect(read(`${DOC}?gclid=1&thread=${ID}.`)).toBe(`${DOC}?thread=${ID}`)
    expect(mendedAddress(at('/o/acme/specs/SHOP/items?view=all&utmost=1'))).toBeNull()
  })

  test('a mended address needs no mending', () => {
    for (const link of LINKS) for (const sign of SIGNS) {
      const mended = mendedAddress(at(`${link}${sign}`))
      if (mended !== null) expect(mendedAddress(at(mended))).toBeNull()
    }
  })
})

test('a key in small letters: the project and the thing, nothing else', () => {
  expect(inCapitals('/o/acme/specs/shop')).toBe('/o/acme/specs/SHOP')
  expect(inCapitals('/o/acme/specs/shop/s/phase-1/requirements')).toBe('/o/acme/specs/SHOP/s/phase-1/requirements')
  expect(inCapitals('/o/acme/specs/shop/items/shop-12')).toBe('/o/acme/specs/SHOP/items/SHOP-12')
  expect(inCapitals('/o/acme/specs/SHOP/feedback/fb-3')).toBe('/o/acme/specs/SHOP/feedback/FB-3')
  for (const path of ['/o/acme/specs/SHOP/items/SHOP-12', '/o/acme/specs/a-name-that-no-key-has', '/o/acme/specs', '/o/acme/settings/members', '/o/acme/settings/usage', '/shared/acme/shop', '/']) expect(inCapitals(path)).toBeNull()
})

describe('the place in a document over a sign-in', () => {
  const kept = new Map<string, string>()
  const store = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) }
  const NOW = 1_800_000_000_000
  afterEach(() => kept.clear())

  test('is there again, once, on its own page', () => {
    keepHash(DOC, '#2.1', store, NOW)
    expect(withKeptHash('/sign-in?returnTo=x', store, NOW + 1_000)).toBe('/sign-in?returnTo=x')
    expect(withKeptHash(`${DOC}?thread=${ID}`, store, NOW + 1_000)).toBe(`${DOC}?thread=${ID}`)
    expect(withKeptHash(DOC, store, NOW + 60_000)).toBe(`${DOC}#2.1`)
    expect(withKeptHash(DOC, store, NOW + 61_000)).toBe(DOC)
  })

  test('never what looks like a token, of no other page, and not the one of a link before', () => {
    for (const [page, hash] of [[DOC, '#code=12345678'], [DOC, '#token=abc'], ['/invite', '#abc'], [DOC, '#'], [DOC, ''], [DOC, `#${'x'.repeat(1_001)}`]] as const) {
      keepHash(DOC, '#2.1', store, NOW)
      keepHash(page, hash, store, NOW)
      expect(kept.size).toBe(0)
    }
  })

  test('not much later, not over a place of its own, nothing without storage or from broken words', () => {
    keepHash(DOC, '#2.1', store, NOW)
    expect(withKeptHash(`${DOC}#3`, store, NOW)).toBe(`${DOC}#3`)
    expect(withKeptHash(DOC, store, NOW + KEPT_HASH_MAX_AGE_MS + 1)).toBe(DOC)
    expect(kept.size).toBe(0)
    for (const raw of ['{', '"text"', `{"to":"${DOC}","at":${NOW}}`, `{"to":"${DOC}","at":${NOW},"hash":"//evil.example"}`, `{"to":"${DOC}","at":${NOW},"hash":"#code=1"}`]) {
      kept.set(KEPT_HASH_KEY, raw)
      expect(withKeptHash(DOC, store, NOW)).toBe(DOC)
    }
    const refuses = { getItem: () => { throw new Error('no') }, setItem: () => { throw new Error('no') }, removeItem: () => { throw new Error('no') } }
    expect(() => keepHash(DOC, '#2', refuses, NOW)).not.toThrow()
    expect(withKeptHash(DOC, refuses, NOW)).toBe(DOC)
    expect(withKeptHash(DOC, null, NOW)).toBe(DOC)
  })
})

test('the address bar has the address that was meant, and a good one is not touched', () => {
  const put: unknown[] = []
  const history = { state: { n: 1 }, replaceState: (...all: unknown[]) => void put.push(all) }
  mendAddress({ location: at(`${DOC}).`), history } as never)
  expect(put).toEqual([[{ n: 1 }, '', DOC]])
  mendAddress({ location: at(`${DOC}?thread=${ID}#2`), history } as never)
  expect(put).toHaveLength(1)
})
