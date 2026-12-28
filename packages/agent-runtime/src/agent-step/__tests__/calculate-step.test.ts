import { describe, expect, test } from 'bun:test'
import type { CaseFileInFolder, FolderFile } from '../../calculations/index.ts'
import { withCaseFiles } from '../calculate-step.ts'

const MB = 1024 * 1024
const file = (id: string, bytes: number, name = `${id}.csv`): CaseFileInFolder => ({ id, name, bytes, digest: `d-${id}`, isTold: false })
const input: FolderFile = { name: 'input.json', bytes: 2, digest: 'd', from: { kind: 'input', value: {} } }

describe('the files of a case in the folder of the programs', () => {
  test('are 60 MB together at most, and a sentence says which one is not there', () => {
    const { files, lines } = withCaseFiles([input], [file('one', 40 * MB), file('two', 20 * MB + 1), file('three', 20 * MB)])
    expect(files.map(({ name }) => name)).toEqual(['input.json', 'one.csv', 'three.csv'])
    expect(lines).toEqual(['one.csv (40.0 MB)', 'not here: the file "two.csv" (20.0 MB), because the files are too large together', 'three.csv (20.0 MB)'])
    // what comes later, with an answer, counts together with what is there
    expect(withCaseFiles(files, [file('four', 1)])).toMatchObject({ files, lines: [expect.stringMatching(/^not here: the file "four\.csv" \(1 byte\)/)] })
  })

  test('are there once, each under a name of its own', () => {
    const first = withCaseFiles([input], [file('one', 1, 'bill.csv'), file('one', 1, 'bill.csv'), file('two', 1, 'bill.csv'), file('three', 1, 'input.json')])
    expect(first.files.map(({ name, from }) => [name, 'id' in from ? from.id : null])).toEqual([['input.json', null], ['bill.csv', 'one'], ['bill-2.csv', 'two'], ['input-2.json', 'three']])
    expect(first.lines).toEqual(['bill.csv (1 byte)', 'bill-2.csv: the file "bill.csv" (1 byte)', 'input-2.json: the file "input.json" (1 byte)'])
    expect(withCaseFiles(first.files, [file('two', 1, 'bill.csv')])).toEqual({ files: first.files, lines: [] })
  })
})
