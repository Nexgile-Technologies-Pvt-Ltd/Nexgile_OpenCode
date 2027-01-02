import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { WholeAmounts } from '../WholeAmounts'

const held = (words: string): string[] => [...renderToStaticMarkup(<WholeAmounts>{words}</WholeAmounts>).matchAll(/<span class="whitespace-nowrap">(.*?)<\/span>/gu)].map(([, one]) => one!)

test('an amount with something between its minus and its digits stays on one line, with all its digits', () => {
  for (const amount of ['-€4,000.00', '−€4,000.00', '-US$5', '-R$\u00a04.000,00', '-CHF\u00a05', '-EUR 1,234,567.89', '-₹1,25,000', '-￥4,000']) {
    expect([amount, held(`It falls under ${amount} today.`), held(amount)]).toEqual([amount, [amount], [amount]])
  }
  expect(held('Between -€4,000.00 and -€500, not €20')).toEqual(['-€4,000.00', '-€500'])
})

test('what no browser breaks is left alone, and no word is lost', () => {
  for (const words of ['', '€4,000.00', '-4.000,00 €', '4,000.00- EUR', 'co-operation', 'A - B 5', 'INV-CH 5 <b>']) expect([words, held(words)]).toEqual([words, []])
  expect(renderToStaticMarkup(<WholeAmounts>{'1 & -€2 <3>'}</WholeAmounts>)).toBe('1 &amp; <span class="whitespace-nowrap">-€2</span> &lt;3&gt;')
})
