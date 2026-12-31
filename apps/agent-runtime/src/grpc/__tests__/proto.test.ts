/** The file for programs (sdks/proto) is that of the routes, and no change of a route breaks a program that was made with an older one. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { grpcFiles, keptNow } from '../../../scripts/proto.ts'
import { openApi } from '../../http/openapi.ts'
import { ROUTES } from '../../routes/index.ts'
import { CALLS } from '../calls.ts'
import { ShapeError } from '../names.ts'
import { type ApiDocument, breaksOf, type Kept } from '../shapes.ts'

const ROOT = resolve(import.meta.dir, '../../../../..')
const api = (): ApiDocument => JSON.parse(JSON.stringify(openApi(ROUTES))) as ApiDocument
type Json = Record<string, any>
/** The routes with one change in the schemas that `find` names. */
function changed(route: string, change: (operation: Json) => void): ApiDocument {
  const all = api()
  for (const methods of Object.values(all.paths)) for (const operation of Object.values(methods)) if (operation.operationId === route) change(operation as Json)
  return all
}
const bodyOf = (operation: Json, all = api() as Json): Json => {
  const schema = operation.requestBody.content['application/json'].schema
  return schema.$ref ? all.components.schemas[schema.$ref.split('/').at(-1)] : schema
}

test('the three files are those of the routes: run "bun run openapi" in apps/agent-runtime after a change', () => {
  for (const [path, text] of Object.entries(grpcFiles(api(), keptNow()))) expect([path, readFileSync(resolve(ROOT, path), 'utf8') === text]).toEqual([path, true])
})

test('every call says what it does, and names the route that does the same', () => {
  const proto = readFileSync(resolve(ROOT, 'sdks/proto/nexgile/runtime/v1/runtime.proto'), 'utf8')
  for (const call of CALLS) expect([call.name, proto.includes(`  rpc ${call.name}(`)]).toEqual([call.name, true])
  expect(proto.replace(/\n *\/\/ /g, ' ').match(/In REST: (GET|POST|PUT|DELETE|PATCH) \//g)).toHaveLength(CALLS.length)
  // nobody would know what "undefined" is
  expect(proto).not.toContain('undefined')
})

describe('a change of a route', () => {
  test('a new field gets the next number, and all others keep theirs', () => {
    const kept = keptNow()
    const next = JSON.parse(grpcFiles(changed('runs.start', (operation) => { bodyOf(operation).properties.colour = { type: 'string', description: 'Which colour.' } }), kept)['sdks/proto/numbers.json']!) as Kept
    const before = kept.messages.StartRequest!
    expect(next.messages.StartRequest).toEqual({ ...before, colour: [Math.max(...Object.values(before).map(([number]) => number)) + 1, 'string'] })
    expect(breaksOf(kept, next)).toEqual([])
  })

  test('a field that is gone, or of another type, is refused, with its name', () => {
    expect(() => grpcFiles(changed('runs.start', (operation) => { delete bodyOf(operation).properties.package }), keptNow())).toThrow('StartRequest.package is gone')
    expect(() => grpcFiles(changed('runs.start', (operation) => { bodyOf(operation).properties.package = { type: 'integer' } }), keptNow())).toThrow('StartRequest.package was')
    expect(() => grpcFiles(changed('runs.start', (operation) => { delete bodyOf(operation).properties.package }), keptNow())).toThrow(ShapeError)
  })

  test('one that is gone for a reason keeps its number, so that no other field gets it', () => {
    const kept = structuredClone(keptNow())
    const [number, type] = kept.messages.StartRequest!.package!
    kept.messages.StartRequest!.package = [number, type, 'since 2.0: nobody needs it']
    const files = grpcFiles(changed('runs.start', (operation) => { delete bodyOf(operation).properties.package }), kept)
    const own = files['sdks/proto/nexgile/runtime/v1/runtime.proto']!.split('message StartRequest {')[1]!.split('\n}')[0]!
    expect(own).toContain(`  reserved ${number};\n  reserved "package";`)
    expect(own.split('\n\n')[0]).not.toContain(`= ${number};`)
    // and it does not come back as something else
    expect(breaksOf(kept, keptNow())).toEqual(['StartRequest.package was gone and is there again: give it another name'])
  })

  test('a call that is gone or takes something else is found', () => {
    const now = structuredClone(keptNow())
    const [first, second] = Object.keys(now.calls) as [string, string]
    const was = now.calls[second]!
    delete now.calls[first]
    now.calls[second] = [was[0], 'Other', was[2]]
    expect(breaksOf(keptNow(), now)).toEqual([`the call ${first} is gone`, `the call ${second} was ${was.join(', ')} and is ${was[0]}, Other, ${was[2]}`])
  })

  test('the numbers of two fields cannot be exchanged', () => {
    const now = structuredClone(keptNow())
    const own = now.messages.StartRequest!
    ;[own.package![0], own.input![0]] = [own.input![0], own.package![0]]
    expect(breaksOf(keptNow(), now)).toHaveLength(2)
  })
})
