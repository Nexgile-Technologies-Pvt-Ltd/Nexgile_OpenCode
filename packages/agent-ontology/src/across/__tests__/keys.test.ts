import { describe, expect, test } from 'bun:test'
import type { SqlConnection, SqlEngine, TableDescription } from '../../from-sql/index.ts'
import { keyQuestions } from '../keys.ts'

const orders = (rows: number, type = 'char(10)'): TableDescription => ({
  schema: 'dbo', name: 'VBAK', kind: 'table', readable: true, primaryKey: ['VBELN'], uniqueKeys: [], foreignKeys: [], rows: { count: rows, how: 'statistics' },
  columns: [{ name: 'VBELN', kind: 'text', type, nullable: false }, { name: 'POSNR', kind: 'integer', type: 'int', nullable: false }, { name: 'PRICE', kind: 'decimal', type: 'decimal(9,2)', nullable: false }, { name: 'NETWR', kind: 'text', type: 'varchar(20)', nullable: true }],
})
/** Writes the statements down, and answers each with the next list of rows. */
function asked(...answers: Record<string, unknown>[][]): { connection: SqlConnection; statements: { text: string; values: readonly unknown[] }[] } {
  const statements: { text: string; values: readonly unknown[] }[] = []
  return { statements, connection: { query: (text: string, values: readonly unknown[]) => { statements.push({ text, values }); return Promise.resolve(answers[statements.length - 1] ?? []) } } as unknown as SqlConnection }
}
const KEYS = ['0001000123', '0001000124', '0001000125', '0001000126'].map((key) => [key])
const found = (count: number) => KEYS.slice(0, count).map(([key]) => ({ k0: key, c0: '12.50' }))
const rows = async (engine: SqlEngine, table: TableDescription, answers: Record<string, unknown>[][], columns = ['VBELN'], keys = KEYS) => {
  const { connection, statements } = asked(...answers)
  return { answer: await keyQuestions(connection, engine).rows({ table, columns }, keys, ['NETWR']), statements }
}

describe('rows by their keys', () => {
  test('out of a large table they are asked for as they stand there, so that its index finds them', async () => {
    const { answer, statements } = await rows('sqlserver', orders(1_200_000), [found(4)])
    expect(answer.ok && answer.value.map(({ key }) => key)).toEqual(KEYS)
    expect(statements).toHaveLength(1)
    // in the sort of the column: SQL Server would turn each of a million rows into the sort of the text otherwise
    expect(statements[0]!.text).toContain('where f.[VBELN] in (cast(@p1 as char(10)), cast(@p2 as char(10)), cast(@p3 as char(10)), cast(@p4 as char(10)))')
    expect(statements[0]!.values).toEqual([...KEYS.flat(), ...KEYS.flat()])
  })
  test('where blanks stand around most of them, the table is gone through', async () => {
    const { answer, statements } = await rows('postgresql', orders(1_200_000, 'character varying(12)'), [found(1), found(4)])
    expect(answer.ok && answer.value).toHaveLength(4)
    expect(statements.map(({ text }) => text.includes('where f."VBELN" in ($1, $2, $3, $4)'))).toEqual([true, false])
  })
  test.each([['a small table', 'sqlserver', 20_000, ['VBELN']], ['a warehouse, which has no index', 'snowflake', 5_000_000, ['VBELN']], ['a number with a point, which is written in another way there', 'sqlserver', 5_000_000, ['PRICE']]] as const)('%s is asked once, with the keys as they are compared', async (_, engine, count, columns) => {
    const { statements } = await rows(engine, orders(count), [found(4)], [...columns])
    expect(statements).toHaveLength(1)
    expect(statements[0]!.text).not.toMatch(/where f\./)
  })
  test('of a key of two columns both have to fit', async () => {
    const keys = [['0001000123', '10'], ['0001000124', '20']]
    const { statements } = await rows('sqlserver', orders(5_000_000), [keys.map(([one, two]) => ({ k0: one, k1: two, c0: '1' }))], ['VBELN', 'POSNR'], keys)
    expect(statements).toHaveLength(1)
    expect(statements[0]!.text).toContain('f.[VBELN] in (cast(@p1 as char(10)), cast(@p2 as char(10))) and f.[POSNR] in (@p3, @p4)')
    expect(statements[0]!.text).toContain('k0 in (@p5, @p6) and k1 in (@p7, @p8)')
  })
})
