/** Two of one name on the map (`map-twins.ts`): told apart wherever a name is shown, and written as they were by the form. */
import { describe, expect, test } from 'bun:test'
import type { DesignMapDocument } from '@nexgile/platform-client'
import { changeOf, firstValues } from '../MapForm'
import { ownNameOf, twinsApart } from '../map-twins'
import { box, system } from './a-system'

const doc = (id: string, title: string, name: string | null, spec: string | null = null): DesignMapDocument => ({ id, title, scope: null, name, spec })
const names = (list: ReadonlyArray<{ name: string }>) => list.map((one) => one.name)

describe('two of one name', () => {
  const twins = system([
    box('Checkout service', { id: 'text:1', documents: [doc('1', 'Checkout service', 'checkout-service')] }),
    box('checkout service', { id: 'text:2', documents: [doc('2', 'Checkout service', 'checkout-service-2'), doc('1', 'Checkout service', 'checkout-service')] }),
    box('Web shop', { id: 'text:3', documents: [doc('3', 'Web shop', 'web-shop')] }),
  ])

  test('a box goes by the short name of its own document; nobody else is changed, and what was read stays as it is', () => {
    const map = twinsApart(twins)
    expect(names(map.boxes)).toEqual(['Checkout service', 'checkout service (…-2)', 'Web shop'])
    expect(map.boxes[2]).toBe(twins.boxes[2]!)
    expect(names(twins.boxes)).toEqual(['Checkout service', 'checkout service', 'Web shop'])
  })

  test('the form has the name as it is written, and sends none that nobody changed', () => {
    const second = twinsApart(twins).boxes[1]!
    const of = { what: 'words', box: second } as const
    expect([ownNameOf(second), ownNameOf(twins.boxes[2]!), firstValues(of).name]).toEqual(['checkout service', 'Web shop', 'checkout service'])
    expect(changeOf(of, firstValues(of))).toBeNull()
    expect(changeOf(of, { ...firstValues(of), name: 'Till' })).toMatchObject({ name: 'Till' })
  })

  test('boxes that no document describes go by their name in the registry, and by a number where nothing is known', () => {
    const map = twinsApart(system([box('Mail', { id: 'a', component: 'Mail' }), box('Mail', { id: 'b', component: 'MailService' }), box('Queue', { id: 'c' }), box('Queue', { id: 'd' })]))
    expect(names(map.boxes)).toEqual(['Mail', 'Mail (…service)', 'Queue (1)', 'Queue (2)'])
  })

  test('features, documents and decisions too: a design of a spec by the short name of the spec', () => {
    const feature = (document: DesignMapDocument, name: string) => ({ document, feature: name, boxes: [] })
    const map = twinsApart(system([], [], {
      features: [feature(doc('1', 'Design', 'basket-design'), 'Basket'), feature(doc('2', 'Design', null, 'basket-again'), 'Basket'), feature(doc('3', 'Design', null, 'till'), 'Till')],
      documents: [doc('4', 'Overview', 'overview'), doc('5', 'Overview', 'overview-2')],
      others: [doc('6', 'Overview', 'overview-3')],
      decisions: [{ document: doc('7', 'One basket', 'one-basket'), status: null, date: null, boxes: [] }, { document: doc('8', 'One basket', 'one-basket-again'), status: null, date: null, boxes: [] }],
    }))
    expect(map.features.map((one) => one.feature)).toEqual(['Basket (…-design)', 'Basket (…-again)', 'Till'])
    expect(map.documents.map((one) => one.title)).toEqual(['Overview', 'Overview (…-2)'])
    // another group of the tree
    expect(map.others.map((one) => one.title)).toEqual(['Overview'])
    expect(map.decisions.map((one) => one.document.title)).toEqual(['One basket', 'One basket (…-again)'])
  })

  test('a map without two of one name is the same object', () => {
    const map = system([box('Web shop')])
    expect(twinsApart(map)).toBe(map)
  })
})
