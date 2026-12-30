import type { DesignedWords } from '../draw.ts'
import type { MailDesign } from '../design.ts'

/** One green point. */
export const POINT = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkqPpfDwAECQHfYyI2ZQAAAABJRU5ErkJggg=='
export const LINK = 'https://agents.northwind.test/answer/finance#0197f0.1.c2VjcmV0'
export const design: MailDesign = {
  colours: { header: '#0b3d2e', button: '#1f7a4d' },
  logo: { type: 'image/png', data: POINT, alt: 'Northwind', width: 40 },
  texts: { en: { header: 'Northwind Purchasing', footer: 'Northwind Ltd, 1 Harbour Road\nregister 4711' }, de: { header: 'Northwind Einkauf', footer: 'Northwind GmbH' } },
}
export const words: DesignedWords = {
  language: 'en', title: 'Is this price right?', paragraphs: ['Dear Supplier 1,', 'Please check the new price,\nso that we can order.'],
  facts: [{ label: 'Price', value: '€4,200.00' }, { label: 'Order', value: '4711' }],
  button: { words: 'Yes, it is right', link: `${LINK}.yes` }, no: { words: 'No, something is wrong', link: `${LINK}.no` },
  who: ['Asked by Price check · Purchasing', 'Only you can open this page, until 2 January 2027.'], address: { words: 'Or open this address:', link: LINK },
}
/** The smallest own HTML that can be used. */
export const OWN = '<h1>{{title}}</h1>{{text}}{{facts}}{{button}}{{no}}{{who}}{{address}}'
