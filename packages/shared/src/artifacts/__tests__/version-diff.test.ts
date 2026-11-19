import { describe, expect, it } from 'bun:test'
import { artifactVersionDiff, diffLines, sideBySideRows } from '../version-diff'

const PLAN_V1 = '# Launch plan\n\nShip the beta on Friday.\n\n## Steps\n\n1. Freeze the branch.\n'
const PLAN_V2 = '# Launch plan\n\nShip the beta on Monday.\n\n## Steps\n\n1. Freeze the branch.\n2. Tell the partners.\n'

describe('line diff (ART-38)', () => {
  it('keeps common lines and marks the changed paragraph', () => {
    const lines = diffLines(PLAN_V1, PLAN_V2)
    expect(lines.filter(l => l.kind === 'removed').map(l => l.text)).toEqual(['Ship the beta on Friday.'])
    expect(lines.filter(l => l.kind === 'added').map(l => l.text)).toEqual(['Ship the beta on Monday.', '2. Tell the partners.'])
    expect(lines.find(l => l.text === '## Steps')).toEqual({ kind: 'same', text: '## Steps', oldNo: 5, newNo: 5 })
  })

  it('pairs a removed and an added line side by side', () => {
    const rows = sideBySideRows(diffLines(PLAN_V1, PLAN_V2))
    const changed = rows.find(r => r.kind === 'changed')!
    expect(changed.left).toEqual({ no: 3, text: 'Ship the beta on Friday.' })
    expect(changed.right).toEqual({ no: 3, text: 'Ship the beta on Monday.' })
    expect(rows.filter(r => r.kind === 'added').map(r => r.right!.text)).toEqual(['2. Tell the partners.'])
  })

  it('handles empty versions and identical ones', () => {
    expect(diffLines('', 'a\nb')).toEqual([{ kind: 'added', text: 'a', newNo: 1 }, { kind: 'added', text: 'b', newNo: 2 }])
    expect(diffLines('a\nb', '').map(l => l.kind)).toEqual(['removed', 'removed'])
    expect(artifactVersionDiff('code', 'x\n', 'x\n')).toMatchObject({ kind: 'text', changed: 0 })
  })

  it('finds a moved line in the middle of a long file', () => {
    const before = Array.from({ length: 500 }, (_, i) => `line ${i}`).join('\n')
    const after = before.replace('line 250\n', 'line 250 edited\n')
    const changed = diffLines(before, after).filter(l => l.kind !== 'same')
    expect(changed).toEqual([
      { kind: 'removed', text: 'line 250', oldNo: 251 },
      { kind: 'added', text: 'line 250 edited', newNo: 251 },
    ])
  })
})

describe('slides, sheet, data and whiteboard adapters (ART-38)', () => {
  it('marks the changed slide of a deck', () => {
    const v1 = JSON.stringify({ slides: [{ title: 'Launch plan' }, { title: 'Steps', bullets: ['Freeze'] }, { title: 'Risks' }] })
    const v2 = JSON.stringify({ slides: [{ title: 'Launch plan' }, { title: 'Steps', bullets: ['Freeze', 'Tell partners'] }, { title: 'Risks' }] })
    const diff = artifactVersionDiff('slides', v1, v2)
    expect(diff.kind).toBe('slides')
    if (diff.kind !== 'slides') return
    expect(diff.slides.map(s => [s.index, s.title, s.status])).toEqual([[1, 'Launch plan', 'same'], [2, 'Steps', 'changed'], [3, 'Risks', 'same']])
    expect(diff.changed).toBe(1)
  })

  it('names added and removed slides; a reordered key is no change', () => {
    const v1 = JSON.stringify([{ title: 'A', note: 'x' }, { title: 'B' }])
    const v2 = JSON.stringify([{ note: 'x', title: 'A' }, { title: 'C' }, { title: 'B' }])
    const diff = artifactVersionDiff('slides', v1, v2)
    if (diff.kind !== 'slides') throw new Error('not slides')
    expect(diff.slides.map(s => `${s.title}:${s.status}`)).toEqual(['A:same', 'C:added', 'B:same'])
  })

  it('lists the changed cells of a sheet', () => {
    const v1 = JSON.stringify({ sheets: [{ name: 'Budget', cells: { A1: { v: 'Item' }, B2: { v: 10 }, B3: { f: 'SUM(B2)' } } }] })
    const v2 = JSON.stringify({ sheets: [{ name: 'Budget', cells: { A1: { v: 'Item' }, B2: { v: 12, fmt: 'currency' }, C1: { v: 'Note' } } }] })
    const diff = artifactVersionDiff('sheet', v1, v2)
    if (diff.kind !== 'sheet') throw new Error('not sheet')
    expect(diff.cells).toEqual([
      { sheet: 'Budget', cell: 'C1', after: 'Note', status: 'added' },
      { sheet: 'Budget', cell: 'B2', before: '10', after: '12 (currency)', status: 'changed' },
      { sheet: 'Budget', cell: 'B3', before: '=SUM(B2)', status: 'removed' },
    ])
  })

  it('lists changed tiles and data rows of a dashboard', () => {
    const base = { title: 'Signups', tiles: [{ kind: 'kpi', label: 'Signups', table: 'monthly', column: 'signups' }, { kind: 'table', title: 'Monthly', table: 'monthly' }] }
    const v1 = JSON.stringify({ ...base, data: { tables: { monthly: { columns: ['month', 'signups'], rows: [['Jan', 120], ['Feb', 180]] } } } })
    const v2 = JSON.stringify({ ...base, tiles: [{ ...base.tiles[0], delta: '+12%' }, base.tiles[1]], data: { tables: { monthly: { columns: ['month', 'signups'], rows: [['Jan', 120], ['Feb', 190], ['Mar', 210]] } } } })
    const diff = artifactVersionDiff('data', v1, v2)
    if (diff.kind !== 'data') throw new Error('not data')
    expect(diff.tiles.map(t => `${t.label}:${t.status}`)).toEqual(['Signups (kpi):changed', 'Monthly (table):same'])
    expect(diff.rows).toEqual([
      { table: 'monthly', row: 2, cells: ['Feb', '180'], status: 'removed' },
      { table: 'monthly', row: 2, cells: ['Feb', '190'], status: 'added' },
      { table: 'monthly', row: 3, cells: ['Mar', '210'], status: 'added' },
    ])
  })

  it('tells added, moved, removed and edited nodes of a whiteboard', () => {
    const v1 = JSON.stringify({ nodes: [{ id: 'a', kind: 'sticky', x: 0, y: 0, text: 'Went well' }, { id: 'b', x: 10, y: 0, text: 'To improve' }, { id: 'c', x: 20, y: 0, text: 'Actions' }], edges: [{ id: 'e1', from: 'a', to: 'b' }] })
    const v2 = JSON.stringify({ nodes: [{ id: 'a', kind: 'sticky', x: 5, y: 0, text: 'Went well' }, { id: 'b', x: 10, y: 0, text: 'To improve!' }, { id: 'd', x: 30, y: 0, text: 'Owners' }], edges: [{ id: 'e2', from: 'a', to: 'd' }] })
    const diff = artifactVersionDiff('whiteboard', v1, v2)
    if (diff.kind !== 'whiteboard') throw new Error('not whiteboard')
    expect(diff.nodes.map(n => `${n.label}:${n.status}`)).toEqual(['Went well:moved', 'To improve!:edited', 'Owners:added', 'Actions:removed'])
    expect(diff.edges.map(e => `${e.label}:${e.status}`)).toEqual(['Went well → Owners:added', 'Went well → To improve:removed'])
  })

  it('falls back to a line diff of pretty JSON when the content is not its shape', () => {
    const diff = artifactVersionDiff('slides', 'not json', '{"x":1}')
    expect(diff.kind).toBe('text')
  })
})
