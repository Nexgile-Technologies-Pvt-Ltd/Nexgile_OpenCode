/**
 * What uses the tables of a system whose SQL stands in the strings of its programs (`../host/sql-strings.cjs`). A made-up
 * shop with what makes such SQL hard to find: constants, `+` and `append`, names put together, and texts that are no SQL.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { UsesArguments, UsesOfThing } from '../index.ts'
import { ask, build, hasNode } from './helpers.ts'

const SHOP = {
  'db/shop.sql': ['orders', 'order_item', 'sku_stock', 'audit_note', 'audit_history', 'list'].map(name => `CREATE TABLE ${name} (\n  id bigint NOT NULL,\n  amount decimal(10,2)\n);`).join('\n'),
  'src/main/java/shop/OrderQueries.java': `package shop;

public class OrderQueries {
    private static final String ITEMS = "order_item";
    private static final char QUOTE = '"';

    /* public static final String OLD = "select * from audit_note"; */
    public static final String FIND = "select o.id, o.amount " + // from audit_note
            "from orders o left outer join " + ITEMS + " i "
            + "on i.order_id = o.id";

    public static final String INSERT_ITEM = "INSERT INTO " + ITEMS + " (id, amount) VALUES (?, ?)";

    public static final String HISTORY = """
            insert into {schema}.audit_history
            select * from audit_note
            """;

    public String ofYear(int year, boolean withStock) {
        StringBuilder query = new StringBuilder("select * from orders_").append(year).append(" where id = 1");
        if (withStock) query.append(" inner join sku_stock s on ").append("s.id = o.id");
        return query.toString();
    }

    public String say(String name) {
        return "Choose one from the list, or update " + name + " from audit_note";
    }
}
`,
  'src/main/java/shop/OrderDao.java': `package shop;

public class OrderDao {
    private Jdbc jdbc;

    public void addItem(long id) {
        jdbc.update(OrderQueries.INSERT_ITEM, new Setter() {
            public void set(Statement statement) {
                statement.setLong(1, id);
            }
        });
    }
}
`,
  'tools/clean.py': `def clean(db, year):
    # delete from audit_note
    db.execute("DELETE FROM audit_history "
               "WHERE year < %s", year)
    db.execute(f"delete from {year}_stock where id = 1")
`,
  'web/stock.ts': `export async function stockOf(db: Db, id: number) {
  const { rows } = await db.query(\`
    SELECT amount
    FROM sku_stock
    WHERE id = \${id}\`)
  return rows
}
`,
  'cmd/list.go': `package main

const everything = \`SELECT id FROM list WHERE id > 0\`
const remote = "SELECT id FROM billing.pay_slip"
`,
}

const line = (file: keyof typeof SHOP, text: string) => SHOP[file].split('\n').findIndex(at => at.includes(text)) + 1

describe.skipIf(!hasNode)('the tables of a system with its SQL in strings', () => {
  let dir: string
  const write = (files: Record<string, string>) => {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, 'app', file)), { recursive: true })
      writeFileSync(join(dir, 'app', file), text)
    }
  }
  const make = () => build({ root: join(dir, 'app'), store: join(dir, 'store') }).last
  const uses = async (args: UsesArguments): Promise<UsesOfThing> => JSON.parse((await ask(join(dir, 'store'), join(dir, 'app'), [['uses', args as unknown as Record<string, unknown>]]))[0]!) as UsesOfThing
  const direct = async (symbol: string) => (await uses({ symbol, steps: 1 })).rows.filter(row => row.file !== 'db/shop.sql').map(row => `${row.how} ${row.name} ${row.file.split('/').pop()}:${row.line}`).sort()

  beforeAll(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'uses-sql-strings-')))
    write(SHOP)
    expect(make()).toMatchObject({ type: 'done', mode: 'full' })
  }, 60_000)
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  const queries = 'src/main/java/shop/OrderQueries.java'

  it('finds the constants that read and write a table, with a name that is a constant itself, and who uses them', async () => {
    expect(await direct('orders')).toEqual([`reads FIND OrderQueries.java:${line(queries, 'from orders o')}`])
    expect(await direct('order_item')).toEqual([`reads FIND OrderQueries.java:${line(queries, 'ITEMS + " i "')}`, `writes INSERT_ITEM OrderQueries.java:${line(queries, 'INSERT_ITEM')}`])
    const { rows } = await uses({ symbol: 'order_item', steps: 2 })
    expect(rows.find(row => row.name === 'addItem')).toMatchObject({ file: 'src/main/java/shop/OrderDao.java', steps: 2, through: 'INSERT_ITEM' })
  }, 60_000)

  it('reads text blocks, appended parts and other languages', async () => {
    expect(await direct('audit_history')).toEqual([`writes HISTORY OrderQueries.java:${line(queries, 'insert into {schema}')}`, `writes clean clean.py:${line('tools/clean.py', 'DELETE FROM')}`])
    expect(await direct('sku_stock')).toEqual([`reads ofYear OrderQueries.java:${line(queries, 'inner join sku_stock')}`, `reads stockOf stock.ts:${line('web/stock.ts', 'FROM sku_stock')}`])
    expect(await direct('list')).toEqual([`reads everything list.go:${line('cmd/list.go', 'FROM list')}`])
  }, 60_000)

  it('takes a comment, a sentence and a name that is put together for no use, and knows a table no script makes', async () => {
    expect(await direct('audit_note')).toEqual([`reads HISTORY OrderQueries.java:${line(queries, '            select * from audit_note')}`])
    for (const symbol of ['orders_', '_stock']) expect((await uses({ symbol, steps: 1 })).rows).toEqual([])
    expect((await uses({ symbol: 'pay_slip', steps: 1 })).rows).toMatchObject([{ name: 'remote', how: 'reads', line: line('cmd/list.go', 'pay_slip') }])
  }, 60_000)

  it('follows a change of a program and of the script that makes a table', async () => {
    write({ 'cmd/list.go': SHOP['cmd/list.go'].replace('FROM list', 'FROM orders'), 'db/shop.sql': `-- moved\n${SHOP['db/shop.sql']}` })
    expect(make()).toMatchObject({ type: 'done', mode: 'update', changed: true })
    expect(await direct('list')).toEqual([])
    expect(await direct('orders')).toHaveLength(2)
    expect(await direct('sku_stock')).toHaveLength(2)
  }, 60_000)
})
