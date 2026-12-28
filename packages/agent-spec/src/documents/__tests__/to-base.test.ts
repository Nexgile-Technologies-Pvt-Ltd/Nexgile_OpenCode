/** The documents of a package move into a knowledge base: only its connection changes, and the package is right afterwards. */
import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { filesOf } from '../../../scripts/check-folder.ts'
import { checkPackage } from '../../check/index.ts'
import { readPackage, writePackage } from '../../files/index.ts'
import { fixture, fixtureRoot } from '../../schema/__tests__/fixtures.ts'
import { ownConnections, toBase } from '../index.ts'

describe('the documents of a package move into a knowledge base', () => {
  test('and only the connection is another one', () => {
    const pkg = fixture('helpdesk')
    const before = structuredClone(pkg)
    expect(ownConnections(pkg)).toEqual(['handbook'])
    const moved = toBase(pkg, { connection: 'handbook', base: 'shop-rules' })
    if (!moved.ok) throw new Error(moved.why)
    expect({ documents: moved.documents.map(({ id }) => id), reads: moved.reads }).toEqual({ documents: ['returns'], reads: ['find-rules'] })
    const { connections, ...rest } = moved.package
    expect(connections!.connections).toEqual({ ledgerly: before.connections!.connections.ledgerly!, handbook: { kind: 'knowledge', base: 'shop-rules', title: 'The handbook of the shop', access: 'itself', test_documents: ['returns'] } })
    expect(rest).toEqual((({ connections: _, ...others }) => others)(before))
    expect(pkg).toEqual(before)
    // as files: one line says which kind it is and where it leads, everything else in the file stays, and the check finds nothing new
    const read = readPackage(filesOf(join(fixtureRoot, 'helpdesk')))
    const written = writePackage(moved.package, read.package)
    if (!written.ok) throw new Error('not written')
    expect([written.changed, written.removed]).toEqual([['connections.yaml'], []])
    const text = new TextDecoder().decode(written.files.get('connections.yaml'))
    expect(text).toStartWith('# Names only.')
    expect(text).toContain('  handbook:\n    kind: knowledge\n    base: shop-rules\n    test_documents: [returns]\n    title: The handbook of the shop\n    access: itself\n')
    const errors = (of: Parameters<typeof checkPackage>[0]) => checkPackage(of).findings.filter(({ severity }) => severity === 'error')
    expect(errors(written.files)).toEqual(errors(read))
    // nothing is left to move
    expect(ownConnections(moved.package)).toEqual([])
    expect(toBase(moved.package, { connection: 'handbook', base: 'shop-rules' })).toEqual({ ok: false, why: 'not_documents', reads: ['find-rules'] })
  })

  test('is refused where nothing can move, with the reads that stand in the way', () => {
    const [helpdesk, everything] = [fixture('helpdesk'), fixture('everything')]
    expect(toBase(helpdesk, { connection: 'toString', base: 'x' })).toEqual({ ok: false, why: 'no_connection', reads: [] })
    expect(toBase({ ...helpdesk, connections: undefined }, { connection: 'handbook', base: 'x' })).toMatchObject({ ok: false, why: 'no_connection' })
    expect(toBase(helpdesk, { connection: 'ledgerly', base: 'x' })).toMatchObject({ ok: false, why: 'not_documents' })
    expect(toBase({ ...helpdesk, documents: {} }, { connection: 'handbook', base: 'x' })).toMatchObject({ ok: false, why: 'no_documents' })
    const [own] = ownConnections(everything)
    expect(toBase(everything, { connection: own!, base: 'x' })).toEqual({ ok: false, why: 'facts', reads: ['by-facts'] })
  })
})
