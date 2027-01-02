/** WIS-5 (#2367): which notes fit a question. */
import { describe, expect, test } from 'bun:test'
import { wordsOf } from '@nexgile/agent-ontology/sayings'
import { fits, notesFor } from '../notes.ts'

const term = (word: string) => ({ schema: null, table: null, term: word })
const table = (name: string, schema = 'sales') => ({ schema, table: name, term: null })
const asked = (question: string, tables: Array<{ schema: string; name: string }> = []) => ({ words: wordsOf(question), tables })

describe('the words of a text', () => {
  test('are small, without accents, and a name of a column is taken apart', () => {
    expect(wordsOf('How many ORDERS did Zürich have in `orders_old`, by customerId?')).toEqual(['how', 'many', 'orders', 'did', 'zurich', 'have', 'in', 'orders', 'old', 'by', 'customer', 'id'])
    expect(wordsOf('先週の売上はいくらですか').length).toBeGreaterThan(2)
    expect(wordsOf('  ?! — ')).toEqual([])
  })
})

describe('a note fits', () => {
  test.each([
    ['active customer', 'How many active customers do we have?'],
    ['active customer', 'How many customers are active?'],
    ['aktiver Kunde', 'Wie viele aktive Kunden haben wir?'],
    ['country', 'Orders by countries'],
    ['MRR', 'what is our mrr'],
    ['売上', '先週の売上はいくらですか'],
    ['café', 'Which cafe sold most?'],
    ['休眠顧客', '休眠顧客は何人いますか'],
    ['未払', '未払の請求書を教えて'],
    ['매출', '지난주 매출은 얼마입니까?'],
    ['활성 고객', '활성 고객이 몇 명 있습니까?'],
    ['客户', '上个月有多少新客户？'],
    ['المبيعات', 'ما هي مبيعات الشهر الماضي؟'],
    ['client actif', 'Combien de clients actifs avons-nous ?'],
  ])('the word "%s" to "%s"', (word, question) => {
    expect(fits(term(word), asked(question))).toBe(true)
  })

  test.each([
    ['active customer', 'How many customers do we have?'],
    ['net', 'Which network is slow?'],
    ['order', 'What is on the border?'],
    ['MRR', 'How many Mr. Rossi are there?'],
    ['?!', 'What?!'],
    ['休眠顧客', '顧客は何人いますか'],
    ['매출', '매입은 얼마입니까?'],
    ['दिन', 'दान कितना है?'],
  ])('the word "%s" not to "%s"', (word, question) => {
    expect(fits(term(word), asked(question))).toBe(false)
  })

  test('a table, when it is asked, and when a word of its name is in the question', () => {
    expect(fits(table('t_4711'), asked('Anything', [{ schema: 'sales', name: 't_4711' }]))).toBe(true)
    expect(fits(table('t_4711'), asked('Anything', [{ schema: 'other', name: 't_4711' }]))).toBe(false)
    expect(fits(table('orders_old'), asked('How many orders last week?'))).toBe(true)
    expect(fits(table('CustomerAddresses'), asked('the address of each customer'))).toBe(true)
    // a short word that many names have is no sign
    expect(fits(table('dim_day'), asked('sales of the day'))).toBe(false)
    expect(fits(table('day'), asked('sales of the day'))).toBe(true)
    // two signs say enough in these writings
    for (const [name, question] of [['売上_明細', '先週の売上はいくらですか'], ['고객', '고객이 몇 명 있습니까?'], ['客户表', '上个月有多少新客户？']] as const) expect([name, fits(table(name), asked(question))]).toEqual([name, true])
  })
})

test('those that fit come first, and the others as long as there is room', () => {
  const notes = [term('margin'), table('orders_old'), term('active customer'), table('people', 'hr')]
  const about = (most: number, question = 'orders of active customers') => notesFor(notes, { question, most }).map(({ term: word, table: name, fits: isFit }) => [word ?? name, isFit])
  expect(about(10)).toEqual([['orders_old', true], ['active customer', true], ['margin', false], ['people', false]])
  expect(about(3)).toEqual([['orders_old', true], ['active customer', true], ['margin', false]])
  expect(about(1)).toEqual([['orders_old', true]])
  expect(about(10, '').map(([, isFit]) => isFit)).toEqual([false, false, false, false])
  expect(notesFor([], { question: 'x', most: 5 })).toEqual([])
})

test('CMP-6: what the map says about the whole company comes last of those that do not fit, and only while it is little; about another source only when it fits', () => {
  const [company, elsewhere] = [(word: string, also: string[] = []) => ({ ...term(word), also, scope: 'company' as const }), (word: string) => ({ ...term(word), scope: 'elsewhere' as const })]
  const about = (notes: Parameters<typeof notesFor>[0], question: string) => notesFor(notes, { question }).map(({ term: word, table: name, fits: isFit }) => `${word ?? name}${isFit ? '' : ' (other)'}`)
  expect(about([company('bundle'), term('margin'), elsewhere('active customer'), company('turnover', ['Umsatz'])], 'orders')).toEqual(['margin (other)', 'bundle (other)', 'turnover (other)'])
  expect(about([company('bundle'), term('margin'), elsewhere('active customer'), company('turnover', ['Umsatz'])], 'Umsatz der active customers')).toEqual(['active customer', 'turnover', 'margin (other)', 'bundle (other)'])
  const many = Array.from({ length: 21 }, (_, at) => company(`word${at} of it`))
  expect([about(many.slice(0, 20), 'x').length, about(many, 'x').length, about(many, 'word3 of it')]).toEqual([20, 0, ['word3 of it']])
})
