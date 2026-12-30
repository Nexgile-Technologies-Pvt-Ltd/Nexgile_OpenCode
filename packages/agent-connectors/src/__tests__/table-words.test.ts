/** Formulas with the words of a table, written with cells (ACT-1, #2135). */
import { expect, test } from 'bun:test'
import { withoutTables } from '../run/microsoft/table-words.ts'

const COSTS = { name: 'Costs', top: 0, left: 1, bottom: 5, right: 4, showHeaders: true, showTotals: true, columns: ['Item', 'Plan', 'Real cost, net', "Bob's [x]"] }
const bare = { ...COSTS, name: 'Bare', top: 9, bottom: 12, showHeaders: false, showTotals: false }
const at = (formula: string, row = 2, column = 3) => withoutTables(formula, { row, column }, [COSTS, bare])

test.each([
  ['=SUM(Costs[Plan])', '=SUM($C$2:$C$5)'],
  ['=SUM(costs[plan])*2', '=SUM($C$2:$C$5)*2'],
  ['=[@Plan]*2', '=$C3*2'],
  ['=Costs[@Plan]-Costs[@[Real cost, net]]', '=$C3-$D3'],
  ['=Costs[[#This Row],[Plan]]', '=$C3'],
  ['=COUNTA(Costs[@])', '=COUNTA($B3:$E3)'],
  ['=SUM(Costs[[Plan]:[Real cost, net]])', '=SUM($C$2:$D$5)'],
  ['=SUM(Costs[@[Plan]:[Real cost, net]])', '=SUM($C3:$D3)'],
  ['=Costs[[#Totals],[Plan]]', '=$C$6'],
  ['=Costs[[#Headers],[Plan]]', '=$C$1'],
  ['=ROWS(Costs[#All])', '=ROWS($B$1:$E$6)'],
  ['=ROWS(Costs[[#Headers],[#Data],[Plan]])', '=ROWS($C$1:$C$5)'],
  ['=ROWS(Costs)', '=ROWS($B$2:$E$5)'],
  ['=ROWS(Costs[])', '=ROWS($B$2:$E$5)'],
  ["=SUM(Costs[Bob''s '[x']])", '=SUM($E$2:$E$5)'],
  ['=SUM(Costs[Real cost, net])', '=SUM($D$2:$D$5)'],
  ['=SUM(Bare[Plan])', '=SUM($C$10:$C$13)'],
])('%s is %s', (formula, wanted) => expect(at(formula)).toBe(wanted))

test.each([
  '=SUM(Other[Plan])', '=Costs[Nobody]', "='Costs'!A1", '=Costs!A1', '="Costs[Plan]"', '=Costs(1)', '=[Other.xlsx]Costs!A1', "='C:\\[Other.xlsx]Costs'!A1", '=A1+B2', '=Bare[#Totals]', '=Costs[Plan', '=MyCosts[Plan]',
])('%s stays', (formula) => expect(at(formula)).toBe(formula))

test('"this row" outside of the rows of the table stays, and without tables nothing changes', () => {
  expect(at('=[@Plan]', 20, 20)).toBe('=[@Plan]')
  expect(at('=Costs[@Plan]', 0)).toBe('=Costs[@Plan]')
  expect(withoutTables('=SUM(Costs[Plan])', { row: 0, column: 0 }, [])).toBe('=SUM(Costs[Plan])')
})
