import { describe, expect, it } from 'bun:test'
import {
  SAVABLE_BLOCK_KINDS,
  artifactTypeForBlock,
  blockTitle,
  blockToArtifactContent,
  deriveSavedArtifactName,
  findSavedArtifact,
  savedArtifactDescription,
  savedFromKey,
  tableBlockToSheet,
  turnIdForMessage,
} from '../save-from-chat'
import { parseSheetContent } from '../../artifact-types/sheet/sheet'
import { validateArtifactName } from '../validation'
import { compileDataArtifact } from '../data'

describe('deriveSavedArtifactName', () => {
  it('takes the first heading, as 2 to 4 words', () => {
    expect(deriveSavedArtifactName('Intro line\n\n## Competitive landscape for 2027 and beyond\n\nText', 'doc')).toBe('Competitive landscape for 2027')
  })

  it('skips headings inside code fences and strips Markdown', () => {
    const text = '```md\n# Not this\n```\n# **Launch** `plan`\n'
    expect(deriveSavedArtifactName(text, 'doc')).toBe('Launch plan')
  })

  it('uses the first words when there is no heading', () => {
    expect(deriveSavedArtifactName('Here is the **summary** of [the call](https://x.y) today.', 'doc')).toBe('Here is the summary')
  })

  it('gives one word a type noun, so the name is always 2 words or more', () => {
    expect(deriveSavedArtifactName('# Roadmap', 'doc')).toBe('Roadmap notes')
    expect(deriveSavedArtifactName('', 'slides', 'Roadmap')).toBe('Roadmap deck')
    expect(deriveSavedArtifactName('', 'mermaid')).toBe('Saved diagram')
    expect(deriveSavedArtifactName('   ', 'doc')).toBe('Saved answer')
  })

  it('prefers a block title, and every derived name passes the store check', () => {
    expect(deriveSavedArtifactName('# Other', 'sheet', 'Pipeline by region.csv')).toBe('Pipeline by region.csv')
    for (const text of ['# A', 'x', '', '# Ünïcode tïtle wörds here more', '1. First step: install', '# 年度水道停水通知計画書最終版第二稿改訂', '# ' + 'n'.repeat(90)]) {
      expect(validateArtifactName(deriveSavedArtifactName(text, 'doc'))).toBeNull()
    }
  })
})

describe('blocks', () => {
  it('maps each block to its artifact type', () => {
    expect(Object.fromEntries(SAVABLE_BLOCK_KINDS.map(k => [k, artifactTypeForBlock(k)]))).toEqual({
      slides: 'slides',
      design: 'design',
      mermaid: 'mermaid',
      datatable: 'sheet',
      spreadsheet: 'sheet',
      'html-preview': 'html',
      chart: 'data',
      table: 'sheet',
      timeline: 'doc',
    })
  })

  it('keeps a deck\'s canvas JSON and a diagram\'s source as they are', () => {
    const deck = JSON.stringify({ title: 'Q3', slides: [{ layout: 'title', title: 'Q3' }] })
    expect(blockToArtifactContent('slides', `${deck}\n`)).toEqual({ type: 'slides', content: deck })
    expect(blockToArtifactContent('mermaid', 'flowchart LR\n  A --> B')).toEqual({ type: 'mermaid', content: 'flowchart LR\n  A --> B' })
    expect(blockToArtifactContent('design', '  ')).toBeNull()
  })

  it('turns a table into sheet content the sheet type reads', () => {
    const code = JSON.stringify({
      title: 'Pipeline',
      columns: [{ key: 'region', label: 'Region', type: 'text' }, { key: 'arr', label: 'ARR', type: 'currency' }, { key: 'won', type: 'boolean' }],
      rows: [{ region: 'North', arr: 1200, won: true }, { region: 'South', arr: null }],
    })
    const made = blockToArtifactContent('datatable', code)
    expect(made?.type).toBe('sheet')
    const parsed = parseSheetContent(JSON.parse(made!.content))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const sheet = parsed.content.sheets[0]!
    expect(sheet.name).toBe('Pipeline')
    expect(sheet.cells).toEqual({
      A1: { v: 'Region' },
      B1: { v: 'ARR' },
      C1: { v: 'won' },
      A2: { v: 'North' },
      B2: { v: 1200, fmt: 'currency' },
      C2: { v: true },
      A3: { v: 'South' },
    })
    expect(sheet.frozen).toEqual({ rows: 1, cols: 0 })
  })

  it('uses the rows a table block read from its file', () => {
    const table = { columns: [{ key: 'a', label: 'A' }], rows: [{ a: 1 }] }
    const made = blockToArtifactContent('spreadsheet', JSON.stringify({ src: '/tmp/x.json', sheetName: 'Data' }), { table })
    expect(JSON.parse(made!.content).sheets[0]).toMatchObject({ name: 'Data', cells: { A1: { v: 'A' }, A2: { v: 1 } } })
    expect(blockToArtifactContent('spreadsheet', JSON.stringify({ src: '/tmp/x.json' }))).toBeNull()
  })

  it('saves an html preview\'s page, never its file path', () => {
    expect(blockToArtifactContent('html-preview', '{"src":"/tmp/a.html"}', { html: '<h1>Hi</h1>' })).toEqual({ type: 'html', content: '<h1>Hi</h1>' })
    expect(blockToArtifactContent('html-preview', '{"src":"/tmp/a.html"}')).toBeNull()
  })

  it('reads a block title from its JSON', () => {
    expect(blockTitle('slides', '{"title":"Board update"}')).toBe('Board update')
    expect(blockTitle('spreadsheet', '{"filename":"forecast.xlsx"}')).toBe('forecast')
    expect(blockTitle('mermaid', 'flowchart LR')).toBeUndefined()
    expect(blockTitle('design', 'not json')).toBeUndefined()
  })

  it('a table block keeps at most 31 characters of sheet name', () => {
    expect(tableBlockToSheet({ columns: [{ key: 'a' }], rows: [] }, 'x'.repeat(40)).sheets[0]!.name).toHaveLength(31)
  })
})

describe('where it came from', () => {
  it('is an English sentence for every type', () => {
    expect((['doc', 'code', 'html', 'app', 'sheet'] as const).map(type => savedArtifactDescription(type, true))).toEqual([
      'Saved from notes in a chat.', 'Saved from code in a chat.', 'Saved from a page in a chat.', 'Saved from an app in a chat.', 'Saved from a table in a chat.',
    ]);
    expect(savedArtifactDescription('doc', false)).toBe('Saved from an answer in a chat.');
  });
});

describe('a table with money', () => {
  it('keeps the currency of each column', () => {
    const columns = [{ key: 'a', type: 'currency', currency: 'EUR' }, { key: 'b', type: 'currency' }]
    expect(tableBlockToSheet({ columns, rows: [{ a: 12.5, b: 3 }] }).sheets[0]!.cells).toMatchObject({ A2: { v: 12.5, fmt: 'currency', cur: 'EUR' }, B2: { v: 3, fmt: 'currency' } })
  })
})

describe('the same answer or block', () => {
  it('is found by the chat, the message and the block', () => {
    const list = [
      { id: 'a', savedFrom: { sessionId: 's', messageId: 'm' } },
      { id: 'b', savedFrom: { sessionId: 's', messageId: 'm', block: 'line:3-9' } },
      { id: 'c' },
    ]
    expect(findSavedArtifact(list, { sessionId: 's', messageId: 'm' })?.id).toBe('a')
    expect(findSavedArtifact(list, { sessionId: 's', messageId: 'm', block: 'line:3-9' })?.id).toBe('b')
    expect(findSavedArtifact(list, { sessionId: 's', messageId: 'm', block: 'line:10-12' })).toBeUndefined()
    expect(findSavedArtifact(list, { sessionId: 'other', messageId: 'm' })).toBeUndefined()
    expect(savedFromKey({ sessionId: 's', messageId: 'm', block: 'line:3-9' })).toBe('s:m:line:3-9')
  })

  it('the provenance turn is the user message that started the answer\'s turn', () => {
    const messages = [
      { id: 'u1', role: 'user' },
      { id: 'a1', role: 'assistant' },
      { id: 'u2', role: 'user' },
      { id: 't', role: 'tool' },
      { id: 'a2', role: 'assistant' },
    ]
    expect(turnIdForMessage(messages, 'a2')).toBe('u2')
    expect(turnIdForMessage(messages, 'a1')).toBe('u1')
    expect(turnIdForMessage(messages, 'missing')).toBeUndefined()
  })
})

describe('inline visuals (ART-48)', () => {
  const chart = JSON.stringify({ type: 'bar', title: 'Plan prices', labels: ['Basic', 'Team', 'Business'], datasets: [{ label: 'USD a month', data: [8, 20, 45] }] })

  it('a chart saves as a dashboard that draws the same chart', () => {
    const made = blockToArtifactContent('chart', chart)!
    expect(made.type).toBe('data')
    const compiled = compileDataArtifact(JSON.parse(made.content))
    expect(compiled.title).toBe('Plan prices')
    const tile = compiled.tiles[0] as { kind: string; spec: { kind: string; labels: string[]; series: Array<{ name: string; values: number[] }> } }
    expect(tile.kind).toBe('chart')
    expect(tile.spec).toMatchObject({ kind: 'bar', labels: ['Basic', 'Team', 'Business'], series: [{ name: 'USD a month', values: [8, 20, 45] }] })
    // A doughnut is the renderer's donut
    const donut = blockToArtifactContent('chart', JSON.stringify({ type: 'doughnut', labels: ['a', 'b'], datasets: [{ data: [1, 2] }] }))!
    expect(JSON.parse(donut.content).tiles[0].chart).toBe('donut')
    expect(blockTitle('chart', chart)).toBe('Plan prices')
  })

  it('a table saves as a sheet with its columns in row 1', () => {
    const made = blockToArtifactContent('table', JSON.stringify({ title: 'Failing tests', columns: ['File', 'Failures'], rows: [['api.spec.ts', 2], ['ui.spec.ts', null]] }))!
    expect(made.type).toBe('sheet')
    const sheet = parseSheetContent(made.content)
    expect(sheet.ok).toBe(true)
    const cells = JSON.parse(made.content).sheets[0]
    expect(cells.name).toBe('Failing tests')
    expect(cells.cells).toMatchObject({ A1: { v: 'File' }, B1: { v: 'Failures' }, A2: { v: 'api.spec.ts' }, B2: { v: 2 }, A3: { v: 'ui.spec.ts' } })
    expect(cells.cells.B3).toBeUndefined()
  })

  it('a timeline saves as a doc that embeds the timeline', () => {
    const made = blockToArtifactContent('timeline', JSON.stringify({ title: 'Release week', items: [{ time: 'Mon', title: 'Branch cut', tone: 'good' }] }))!
    expect(made.type).toBe('doc')
    expect(made.content).toStartWith('# Release week\n\n```timeline\n')
    const embedded = /```timeline\n([\s\S]*?)\n```/.exec(made.content)![1]!
    expect(JSON.parse(embedded)).toEqual({ items: [{ time: 'Mon', title: 'Branch cut', tone: 'good' }] })
  })

  it('a visual that does not parse saves nothing', () => {
    expect(blockToArtifactContent('chart', '{"labels":')).toBeNull()
    expect(blockToArtifactContent('table', '{"columns":[]}')).toBeNull()
  })
})
