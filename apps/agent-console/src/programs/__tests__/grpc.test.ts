/** The lines of the page "gRPC" are those of the example programs, which run in CI (`agents-grpc.yml`). */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'bun:test'
import { GRPC_LANGUAGES, type GrpcLanguage, grpcExample, grpcStart, isGrpcLanguage, type StartWith } from '../grpc.ts'

/** The file of each program, and how it writes the three values. */
const PROGRAMS: Readonly<Record<GrpcLanguage, [file: string, StartWith]>> = {
  go: ['go/main.go', { area: 'area', workflow: 'workflow', key: '"order-" + order' }],
  java: ['java/src/main/java/test/acme/erp/Erp.java', { area: 'AREA', workflow: 'WORKFLOW', key: '"order-" + order' }],
  csharp: ['csharp/Program.cs', { area: 'area', workflow: 'workflow', key: '$"order-{order}"' }],
  python: ['python/erp.py', { area: 'AREA', workflow: 'WORKFLOW', key: 'f"order-{order}"' }],
}
/** A comma before the end of a list is only there when the list has lines of its own. */
const letters = (code: string): string => code.replace(/\s+/g, '').replace(/,(?=[)}])/g, '')

for (const language of GRPC_LANGUAGES) {
  test(`${language}: what the page shows stands in the example`, () => {
    const [file, start] = PROGRAMS[language]
    const program = letters(readFileSync(join(import.meta.dir, '../../../../../sdks/grpc', file), 'utf8'))
    expect(program).toContain(letters(grpcStart(language, start)))
    expect(grpcExample(language, 'finance')).toContain('"finance"')
  })
}

test('a language of the address that there is not is none', () => {
  expect(['go', 'csharp', 'GO', 'toString', '', null].map(isGrpcLanguage)).toEqual([true, true, false, false, false, false])
})
