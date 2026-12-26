/**
 * What uses the tables of a system that Liquibase makes them for (`../host/changelogs.cjs`) and that asks for them with
 * jOOQ (`../host/query-builders.cjs`): not one line of SQL. A made-up shop in Kotlin and Java.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { SettingTables, UsesArguments, UsesOfThing } from '../index.ts'
import { ask, build, hasNode } from './helpers.ts'

const { changesInXml, changesInYaml } = createRequire(import.meta.url)('../../host/changelogs.cjs') as Record<'changesInXml' | 'changesInYaml', (text: string) => Array<{ makes: boolean; view?: true; table: string | null; schema: string | null; line: number; end: number; columns: Array<{ name: string | null; type: string | null; line: number }> }>>

const SHOP = {
  'src/main/resources/db/changelog/0001-first.yml': `databaseChangeLog:
- changeSet:
    id: create-orders
    author: a
    changes:
    - createTable:
        # what the shop sells
        columns:
        - column:
            name: id
            type: char(26)
            constraints:
              primaryKey: true
              primaryKeyName: orders_pk
        - column: { name: amount, type: "decimal(10,2)" }
        tableName: orders
    - createIndex:
        indexName: by_amount
        tableName: orders
    rollback:
    - dropTable:
        tableName: orders
- changeSet:
    id: create-tasks
    changes:
      - createTable:
          tableName: tasks
          columns:
            - column:
                name: id
                type: bigint
      - createTable:
          tableName: \${prefix}_notes
`,
  'src/main/resources/db/changelog/0002-more.yml': `databaseChangeLog:
  - changeSet:
      changes:
        - addColumn:
            tableName: orders
            columns:
              - column:
                  name: paid_at
                  type: timestamp
`,
  'src/main/resources/db/items.xml': `<?xml version="1.0"?>
<databaseChangeLog xmlns="http://www.liquibase.org/xml/ns/dbchangelog">
  <!-- <createTable tableName="old_item"><column name="id" type="int"/></createTable> -->
  <changeSet id="1" author="a">
    <createTable tableName="order_item" schemaName="shop"
                 remarks="1 > 0">
      <column name="order_id" type="char(26)"><constraints nullable="false"/></column>
      <column name="qty" type="int"/>
    </createTable>
  </changeSet>
</databaseChangeLog>
`,
  'src/main/resources/db/changelog/0003-views.yml': `databaseChangeLog:
  - changeSet:
      changes:
        - createView:
            viewName: first_order
            selectQuery: |
              select id from orders
        - renameView:
            oldViewName: first_order
            newViewName: open_order
        - sql:
            sql: CREATE OR REPLACE VIEW shop.late_order AS select id from orders
`,
  'src/main/resources/application.yml': 'createTable:\n  tableName: not_a_table\n',
  'src/main/kotlin/shop/tables.kt': `package shop

import org.jooq.impl.DSL.table

internal val tasksTable = table("tasks")
`,
  'src/main/kotlin/shop/OrderRepository.kt': `package shop

import org.jooq.DSLContext
import org.jooq.impl.DSL
import org.jooq.impl.DSL.field
import org.jooq.impl.DSL.name
import org.jooq.impl.DSL.table

class OrderRepository(private val jooq: DSLContext) {
  private val itemTable = "order_item"

  fun save(id: String) {
    jooq
      .insertInto(table("orders"))
      .set(field("id"), id)
      .execute()
  }

  // jooq.deleteFrom(table("audit_note"))
  fun find(id: String) =
    jooq.select(field("id"), field("amount"))
      .from(
        table("orders").\`as\`("o"), table(name("shop", "order_item")).\`as\`("i")
      )
      .where(field("id").eq(id))
      .fetch()

  fun clean(year: Int) {
    val history = DSL.table("order_history")
    jooq.deleteFrom(history).where(field("year").lt(year)).execute()
    jooq.update(table("orders_$year")).set(field("id"), 1).execute()
    jooq.delete(DSL.table(itemTable)).execute()
    jooq.update(tasksTable).set(field("id"), 1).execute()
    listOf("a").forEach { bigquery.table("orders") }
  }

  fun tableOf(kind: Kind) = when (kind) {
    Kind.ORDER -> table("orders")
    else -> table("tasks")
  }
}
`,
  'src/main/java/shop/PriceDao.java': `package shop;

import static shop.db.Tables.PRICE_LIST;

import org.jooq.DSLContext;
import shop.db.Tables;

public class PriceDao {
    private DSLContext create;

    public void raise(int id) {
        create.update(PRICE_LIST).set(PRICE_LIST.AMOUNT, PRICE_LIST.AMOUNT.plus(1)).execute();
    }

    public int count() {
        return create.fetchCount(Tables.PRICE_LIST);
    }

    public boolean remove(Price from) {
        return prices.delete(from) || prices.update(OTHER_LIST);
    }
}
`,
  'src/main/java/shop/NoteDao.java': `package shop;

import org.springframework.jdbc.core.simple.SimpleJdbcInsert;

public class NoteDao {
    private static final String NOTES = "customer_note";

    public Number add(DataSource source, Map<String, Object> note) {
        return new SimpleJdbcInsert(source).withTableName(NOTES).usingGeneratedKeyColumns("id").executeAndReturnKey(note);
    }
}
`,
  // one table is only read; what others do with the other one, which this hands on, nobody sees here
  'src/main/kotlin/shop/ShelfRepository.kt': `package shop

import org.jooq.DSLContext
import org.jooq.impl.DSL.table

class ShelfRepository(private val jooq: DSLContext) {
  val Size.shelves: Table<Record> get() = when (this) {
    Size.LARGE -> table("large_shelf")
    else -> table("shelf")
  }

  fun all() = jooq.selectFrom(table("large_shelf")).fetch()

  fun openings() = jooq.selectFrom(table("opening")).fetch()

  // views, which nobody ever writes
  fun open() = jooq.selectFrom(table("open_order")).fetch()

  fun late() = jooq.selectFrom(table("late_order")).fetch()
}
`,
  'web/Shelf.stories.tsx': 'export const Example = () => <Query text="SELECT id FROM example_shelf WHERE id > 1" />\n',
  'src/main/resources/db/report.sql': 'CREATE PROCEDURE late_report AS\nBEGIN\n  SELECT id INTO v_id FROM late_order WHERE id > 1;\nEND;\n/\n',
  // what a screen shows of a query is run by nobody
  'web/queryHelp.ts': `export const HELP = {
  example: 'SELECT sum(amount) FROM web_sales WHERE id > 1',
  placeholder:
    'SELECT id FROM web_orders WHERE id > 1',
  query: 'SELECT id FROM web_queries WHERE id > 1',
}
`,
  'src/main/groovy/shop/Report.groovy': `package shop

class Report {
  def sql

  def rows() {
    sql.rows('select id from orders where amount > 0')
  }
}
`,
}

const line = (file: keyof typeof SHOP, text: string, after = 0) => SHOP[file].split('\n').findIndex((at, index) => index >= after && at.includes(text)) + 1

describe('the tables of a changelog', () => {
  it('reads what a change makes in YAML, whatever the order of its keys, and nothing of other files', () => {
    const [orders, tasks, unnamed] = changesInYaml(SHOP['src/main/resources/db/changelog/0001-first.yml'])
    expect(orders).toEqual({
      makes: true, table: 'orders', schema: null, line: 6, end: 16,
      columns: [{ name: 'id', type: 'char(26)', line: 10 }, { name: 'amount', type: 'decimal(10,2)', line: 15 }],
    })
    expect(tasks).toMatchObject({ table: 'tasks', columns: [{ name: 'id', type: 'bigint' }] })
    expect(unnamed?.table).toBeNull()
    expect(changesInYaml(SHOP['src/main/resources/application.yml'])).toEqual([])
    expect(changesInYaml(SHOP['src/main/resources/db/changelog/0001-first.yml'].replaceAll('\n', '\r\n'))).toEqual(changesInYaml(SHOP['src/main/resources/db/changelog/0001-first.yml']))
  })

  it('reads the same in XML', () => {
    const text = SHOP['src/main/resources/db/items.xml'].replace(/<!--.*-->/, '')
    expect(changesInXml(text)).toEqual([{
      makes: true, table: 'order_item', schema: 'shop', line: 5, end: 9,
      columns: [{ name: 'order_id', type: 'char(26)', line: 7 }, { name: 'qty', type: 'int', line: 8 }],
    }])
    expect(changesInXml('<beans><createTable tableName="x"></createTable></beans>')).toEqual([])
  })

  it('reads the views, also those that SQL in a change makes, and takes none for a table', () => {
    const viewsOf = (changes: ReturnType<typeof changesInYaml>) => changes.filter(one => one.view).map(one => `${one.schema ?? ''}.${one.table}:${one.line}`)
    expect(viewsOf(changesInYaml(SHOP['src/main/resources/db/changelog/0003-views.yml']))).toEqual(['.first_order:4', '.open_order:8', 'shop.late_order:12'])
    expect(viewsOf(changesInYaml('databaseChangeLog:\n- changeSet:\n    changes:\n    # create view no_view as select 1\n    - dropView:\n        viewName: gone_view\n    - sql: select id from view_of_all\n'))).toEqual([])
    expect(viewsOf(changesInXml(`<databaseChangeLog>
<createView viewName="open_order" schemaName="shop">select id from orders</createView>
<renameView oldViewName="a" newViewName="b"/><sql>create algorithm = merge view \`c\` as select 1</sql></databaseChangeLog>`))).toEqual(['shop.open_order:2', '.b:3', '.c:3'])
  })
})

describe.skipIf(!hasNode)('the tables of a system that Liquibase makes and jOOQ asks', () => {
  let dir: string
  const write = (files: Record<string, string>) => {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, 'app', file)), { recursive: true })
      writeFileSync(join(dir, 'app', file), text)
    }
  }
  const make = () => build({ root: join(dir, 'app'), store: join(dir, 'store') }).last
  const uses = async (args: UsesArguments): Promise<UsesOfThing> => JSON.parse((await ask(join(dir, 'store'), join(dir, 'app'), [['uses', args as unknown as Record<string, unknown>]]))[0]!) as UsesOfThing
  const direct = async (symbol: string) => (await uses({ symbol, steps: 1 })).rows.map(row => `${row.how} ${row.name} ${row.file.split('/').pop()}:${row.line}`).sort()
  const repository = 'src/main/kotlin/shop/OrderRepository.kt'

  beforeAll(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'uses-query-builders-')))
    write(SHOP)
    expect(make()).toMatchObject({ type: 'done', mode: 'full' })
  }, 60_000)
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('declares the table where the changelog makes it', async () => {
    const { target } = await uses({ symbol: 'orders', steps: 1 })
    expect(target).toMatchObject({ name: 'orders', what: 'table', file: 'src/main/resources/db/changelog/0001-first.yml', line: 6, places: 1 })
    expect((await uses({ symbol: 'shop.order_item', steps: 1 })).target).toMatchObject({ what: 'table', file: 'src/main/resources/db/items.xml', line: 5 })
    for (const symbol of ['old_item', 'not_a_table', 'by_amount']) expect((await uses({ symbol, steps: 1 })).target).toBeNull()
  }, 60_000)

  it('finds who changes a table, who reads it and who only names it', async () => {
    expect(await direct('orders')).toEqual([
      `reads find OrderRepository.kt:${line(repository, '`as`("o")')}`,
      `reads rows Report.groovy:${line('src/main/groovy/shop/Report.groovy', 'select id')}`,
      `uses tableOf OrderRepository.kt:${line(repository, 'Kind.ORDER')}`,
      `writes save OrderRepository.kt:${line(repository, 'insertInto')}`,
    ])
    expect(await direct('order_item')).toEqual([`reads find OrderRepository.kt:${line(repository, '`as`("i")')}`, `writes clean OrderRepository.kt:${line(repository, 'itemTable))')}`])
    expect(await direct('tasks')).toEqual([`uses tableOf OrderRepository.kt:${line(repository, 'else ->')}`, `uses tasksTable tables.kt:${line('src/main/kotlin/shop/tables.kt', 'tasksTable')}`, `writes clean OrderRepository.kt:${line(repository, 'tasksTable')}`])
  }, 60_000)

  it('knows a table that nothing here makes: by a value, by the classes jOOQ makes, by an insert of Spring', async () => {
    expect((await uses({ symbol: 'order_history', steps: 1 })).target).toMatchObject({ what: 'undeclared', file: null })
    expect(await direct('order_history')).toEqual([`writes clean OrderRepository.kt:${line(repository, 'deleteFrom(history)')}`])
    expect(await direct('price_list')).toEqual([`reads count PriceDao.java:${line('src/main/java/shop/PriceDao.java', 'fetchCount')}`, `writes raise PriceDao.java:${line('src/main/java/shop/PriceDao.java', 'create.update')}`])
    expect(await direct('customer_note')).toEqual([`writes add NoteDao.java:${line('src/main/java/shop/NoteDao.java', 'withTableName')}`])
    for (const symbol of ['audit_note', 'orders_', 'other_list']) expect((await uses({ symbol, steps: 1 })).rows).toEqual([])
  }, 60_000)

  it('knows the columns, also one that a later change adds', async () => {
    const paid = await uses({ symbol: 'orders.paid_at', steps: 1 })
    expect(paid.column).toMatchObject({ name: 'paid_at' })
    expect((await uses({ symbol: 'orders', column: 'amount', steps: 1 })).rows.map(row => row.name).sort()).toEqual(['find', 'rows'])
  }, 60_000)

  it('says of a table that nobody changes it only when no code hands it on, and takes a story for a test', async () => {
    const { candidates } = JSON.parse((await ask(join(dir, 'store'), join(dir, 'app'), [['settings', { hidden: [] }]]))[0]!) as SettingTables
    expect(candidates.map(one => `${one.name}: ${one.why.join()}`)).toEqual(['opening: never_written', 'web_queries: never_written'])
    expect((await uses({ symbol: 'example_shelf', steps: 1 })).rows).toMatchObject([{ test: true }])
    // a view that is read is a view, and an example on a screen reads nothing
    for (const symbol of ['open_order', 'late_order']) expect((await uses({ symbol, steps: 1 }))).toMatchObject({ target: { what: 'view' }, rows: { length: 1 } })
    for (const symbol of ['web_sales', 'web_orders']) expect((await uses({ symbol, steps: 1 })).rows).toEqual([])
    expect((await uses({ symbol: 'web_queries', steps: 1 })).rows).toHaveLength(1)
  }, 60_000)

  it('follows a changelog and a program that change', async () => {
    const [first, tables] = ['src/main/resources/db/changelog/0001-first.yml', 'src/main/kotlin/shop/tables.kt'] as const
    write({ [first]: SHOP[first].replace('tableName: tasks', 'tableName: jobs').replace('databaseChangeLog:\n', 'databaseChangeLog:\n# one line more\n'), [tables]: SHOP[tables].replace('"tasks"', '"jobs"') })
    expect(make()).toMatchObject({ type: 'done', mode: 'update' })
    expect((await uses({ symbol: 'jobs', steps: 1 })).target).toMatchObject({ what: 'table', file: first })
    expect(await direct('jobs')).toEqual([expect.stringContaining('uses tasksTable'), `writes clean OrderRepository.kt:${line(repository, 'tasksTable')}`])
    expect((await uses({ symbol: 'tasks', steps: 1 })).target).toMatchObject({ what: 'undeclared' })
    expect((await uses({ symbol: 'orders', steps: 1 }))).toMatchObject({ target: { line: 7 }, rows: { length: 4 } })
  }, 60_000)
})
