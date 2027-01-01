/** USE-4 (#2468): numbers that Slack and Teams draw themselves, checked by what the made-up ones take. */
import { describe, expect, test } from 'bun:test'
import { blocksProblem } from '../../../../../infra/dev/fake-apps/slack.ts'
import { cardProblem } from '../../../../../infra/dev/fake-apps/teams.ts'
import { type Chart, drawable } from '../chart.ts'
import type { Message } from '../channel.ts'
import { blocksOf } from '../slack/blocks.ts'
import { workCard } from '../teams/cards.ts'

const chart = (over: Partial<Chart> = {}): Chart => ({ title: 'Turnover by region', isLine: false, labels: ['North', 'South', 'West'], series: [{ name: 'EUR', values: [3, -1, 2.5] }], ...over })
const message = (one: Chart): Message => ({ text: '**3**', agent: 'Nexgile', chart: one })
const inSlack = (one: Chart) => { const blocks = blocksOf(message(one), 'id'); expect(blocksProblem(blocks)).toBeNull(); return blocks.find(({ type }) => type === 'data_visualization') as Record<string, any> | undefined }
const inTeams = (one: Chart) => { const card = workCard(message(one), 'id'); expect(cardProblem(card)).toBeNull(); return card.body.find(({ type }) => type.startsWith('Chart.')) as Record<string, any> | undefined }

describe('a chart', () => {
  test('has the same numbers in both, and stands below the text', () => {
    expect(inSlack(chart())).toEqual({
      type: 'data_visualization', title: 'Turnover by region',
      chart: { type: 'bar', series: [{ name: 'EUR', data: [{ label: 'North', value: 3 }, { label: 'South', value: -1 }, { label: 'West', value: 2.5 }] }], axis_config: { categories: ['North', 'South', 'West'] } },
    })
    expect(blocksOf(message(chart()), 'id').map(({ type }) => type)).toEqual(['markdown', 'data_visualization', 'context'])
    expect(inTeams(chart())).toMatchObject({ type: 'Chart.VerticalBar.Grouped', fallback: 'drop', showBarValues: true, data: [{ legend: 'EUR', values: [{ x: 'North', y: 3 }, { x: 'South', y: -1 }, { x: 'West', y: 2.5 }] }] })
  })

  test('of a time is a line in Slack, and columns in Teams', () => {
    const labels = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`)
    const year = chart({ isLine: true, labels, series: [{ name: 'this year', values: labels.map((_, i) => i) }, { name: 'last year', values: labels.map((_, i) => i * 2) }] })
    expect(inSlack(year)!.chart.type).toBe('line')
    expect([inTeams(year)!.data.length, inTeams(year)!.showBarValues]).toEqual([2, undefined])
  })

  test('with long names has short ones, and none is drawn when two of them would look the same', () => {
    const long = ['A customer with a very long name', 'Another one with a long name', 'B']
    expect(inSlack(chart({ labels: long, title: 'x'.repeat(200) }))!.chart.axis_config.categories).toEqual(['A customer with a v…', 'Another one with a…', 'B'])
    for (const one of [chart({ labels: [`${'x'.repeat(30)} 1`, `${'x'.repeat(30)} 2`, 'B'] }), chart({ labels: ['A', 'A', 'B'] }), chart({ labels: ['A', ' ', 'B'] })]) expect([drawable(one), inSlack(one), inTeams(one)]).toEqual([null, undefined, undefined])
  })

  test('that says nothing, too much or no number is left out, and the text stays', () => {
    const many = Array.from({ length: 21 }, (_, i) => `n ${i}`)
    for (const one of [
      chart({ labels: ['A'], series: [{ name: 'EUR', values: [1] }] }), chart({ labels: many, series: [{ name: 'EUR', values: many.map(() => 1) }] }), chart({ series: [] }), chart({ series: [{ name: '', values: [1, 2, 3] }] }),
      chart({ series: [{ name: 'EUR', values: [1, 2] }] }), chart({ series: [{ name: 'EUR', values: [1, Number.NaN, 3] }] }), chart({ series: [{ name: 'a', values: [1, 2, 3] }, { name: 'a', values: [1, 2, 3] }] }),
      chart({ series: Array.from({ length: 7 }, (_, i) => ({ name: `s${i}`, values: [1, 2, 3] })) }),
    ]) expect([drawable(one), inSlack(one), inTeams(one), blocksOf(message(one), 'id')[0]!.type]).toEqual([null, undefined, undefined, 'markdown'])
  })

  test('has names of a source as names, whatever stands in them', () => {
    const names = ['<!here>', '@channel', '[a](https://x.example)']
    expect(inSlack(chart({ labels: names }))!.chart.axis_config.categories).toEqual(['‹!here›', '@channel', '[a](https://x.examp…'])
    expect(inTeams(chart({ labels: names }))).toBeDefined()
  })
})
