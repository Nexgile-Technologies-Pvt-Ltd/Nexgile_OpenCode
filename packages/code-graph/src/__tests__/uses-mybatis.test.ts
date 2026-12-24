/**
 * What uses the tables of a Java system whose SQL is MyBatis' (`../host/mappers.cjs`): in XML files beside the Java, or in
 * annotations. A made-up shop with what makes such SQL hard to read: fragments, dynamic elements, names that are settings.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { SettingTables, UsesArguments, UsesOfThing } from '../index.ts'
import { ask, build, hasNode } from './helpers.ts'

const SHOP = {
  'db/shop.sql': [
    ...['orders', 'order_item', 'sku_stock', 'audit_note'].map(name => `CREATE TABLE \`${name}\` (\n  \`id\` bigint NOT NULL,\n  \`use_points\` int COMMENT '积分',\n  \`amount\` decimal(10,2)\n) ENGINE=InnoDB;`),
    'CREATE TABLE `shop_setting` (\n  `id` bigint NOT NULL,\n  `max_amount` decimal(10,2)\n) ENGINE=InnoDB;',
  ].join('\n'),
  'src/main/java/shop/OrderDao.java': `package shop;

import org.apache.ibatis.annotations.Param;

public interface OrderDao {
    int insertList(@Param("list") java.util.List<Order> list);
    int cancel(@Param("ids") java.util.List<Long> ids);
    Order find(Long id);
}
`,
  'src/main/java/shop/OrderService.java': `package shop;

public class OrderService {
    private OrderDao orderDao;

    public Order show(Long id) {
        return orderDao.find(id);
    }
}
`,
  'src/main/resources/dao/OrderDao.xml': `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE mapper PUBLIC "-//mybatis.org//DTD Mapper 3.0//EN" "http://mybatis.org/dtd/mybatis-3-mapper.dtd">
<mapper namespace="shop.OrderDao">
    <sql id="columns">
        o.id, o.use_points
    </sql>
    <!-- select * from audit_note -->
    <insert id="insertList">
        <selectKey resultType="long" keyProperty="id" order="AFTER">
            SELECT LAST_INSERT_ID()
        </selectKey>
        insert into orders
        <trim prefix="(" suffix=")" suffixOverrides=",">
            <if test="list != null and list.size > 0">id, amount,</if>
        </trim>
        values
        <foreach collection="list" item="item" separator="," open="(" close=")">#{item.id}, #{item.amount}</foreach>
    </insert>
    <update id="cancel">
        UPDATE \`orders\`
        <set>
            status = 4,
            order_item = 1,
        </set>
        <where>
            <![CDATA[ amount < 100 AND id IN (SELECT order_id FROM order_item WHERE lock_count <> 0) ]]>
            <if test="ids != null"> AND id in <foreach collection="ids" item="id" open="(" separator="," close=")">#{id}</foreach></if>
        </where>
    </update>
    <select id="find" resultType="shop.Order">
        select <include refid="columns"/>, 'from audit_note' as note -- from audit_note
        from orders o
        <include refid="shop.StockDao.joined"/>
        left join order_log_\${year} l on l.order_id = o.id
        left join \${schema}.coupon c on c.id = o.coupon_id
        where o.amount &lt; #{max}
    </select>
</mapper>
`,
  'src/main/resources/dao/StockDao.xml': `<?xml version="1.0" encoding="UTF-8"?>
<mapper namespace='shop.StockDao'>
    <sql id="joined">left join sku_stock s on s.order_id = o.id</sql>
    <select id="none" resultType="int">select 1 from dual</select>
</mapper>
`,
  'src/main/resources/old/Setting.xml': `<sqlMap namespace="Setting">
  <select id="load" parameterClass="long">SELECT * FROM shop_setting WHERE id = #id# <dynamic prepend="AND"><isNotNull property="kind">kind = $kind$</isNotNull></dynamic></select>
</sqlMap>
`,
  'src/main/java/shop/StockMapper.java': `package shop;

import org.apache.ibatis.annotations.*;

public interface StockMapper {
    @Select("SELECT id, amount " +
            "FROM sku_stock WHERE id = #{id}")
    Stock get(Long id);

    @Update({"<script>",
        "UPDATE sku_stock",
        "<set><if test='amount != null'>amount = #{amount}, order_item = 1</if></set>",
        "WHERE id = #{id}",
        "</script>"})
    int change(Stock stock);

    int count();
}
`,
  'src/main/java/shop/Stock.java': `package shop;

import com.baomidou.mybatisplus.annotation.TableName;

@TableName(value = "sku_stock", autoResultMap = true)
public class Stock {
    private Long id;
}
`,
}

const line = (file: keyof typeof SHOP, text: string) => SHOP[file].split('\n').findIndex(at => at.includes(text)) + 1

describe.skipIf(!hasNode)('the tables of a system with MyBatis', () => {
  let dir: string
  const write = (files: Record<string, string>) => {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, 'app', file)), { recursive: true })
      writeFileSync(join(dir, 'app', file), text)
    }
  }
  const make = () => build({ root: join(dir, 'app'), store: join(dir, 'store') }).last
  const uses = async (args: UsesArguments): Promise<UsesOfThing> => JSON.parse((await ask(join(dir, 'store'), join(dir, 'app'), [['uses', args as unknown as Record<string, unknown>]]))[0]!) as UsesOfThing
  const direct = async (symbol: string, column?: string) => (await uses({ symbol, column, steps: 1 })).rows.filter(row => row.file !== 'db/shop.sql').map(row => `${row.how} ${row.name} ${row.file.split('/').pop()}:${row.line}`).sort()

  beforeAll(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'uses-mybatis-')))
    write(SHOP)
    expect(make()).toMatchObject({ type: 'done', mode: 'full' })
  }, 60_000)
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  const xml = 'src/main/resources/dao/OrderDao.xml'
  const java = 'src/main/java/shop/StockMapper.java'

  it('finds the statements that read and write a table, and the Java that runs them', async () => {
    expect(await direct('orders')).toEqual([
      `reads find OrderDao.xml:${line(xml, 'from orders o')}`,
      `writes cancel OrderDao.xml:${line(xml, 'UPDATE `orders`')}`,
      `writes insertList OrderDao.xml:${line(xml, 'insert into orders')}`,
    ])
    const { rows } = await uses({ symbol: 'orders', steps: 3 })
    expect(rows.find(row => row.name === 'show')).toMatchObject({ file: 'src/main/java/shop/OrderService.java', steps: 3, through: 'find' })
  }, 60_000)

  it('takes a list of columns, a text or a comment for no table, and a fragment for a part of the statement', async () => {
    expect(await direct('order_item')).toEqual([`reads cancel OrderDao.xml:${line(xml, 'FROM order_item')}`])
    expect(await direct('audit_note')).toEqual([])
    expect(await direct('sku_stock')).toEqual([
      `reads find OrderDao.xml:${line(xml, 'StockDao.joined')}`,
      `reads get StockMapper.java:${line(java, 'FROM sku_stock')}`,
      `uses Stock Stock.java:${line('src/main/java/shop/Stock.java', '@TableName')}`,
      `writes change StockMapper.java:${line(java, 'UPDATE sku_stock')}`,
    ])
  }, 60_000)

  it('knows a table no script makes, with a setting for its schema, and no name that is put together', async () => {
    expect((await uses({ symbol: 'coupon', steps: 1 })).rows).toMatchObject([{ name: 'find', how: 'reads', line: line(xml, 'coupon c') }])
    expect((await uses({ symbol: 'order_log_', steps: 1 })).rows).toEqual([])
    expect((await uses({ symbol: 'dual', steps: 1 })).rows).toEqual([])
  }, 60_000)

  it('finds a column that a statement names in a fragment', async () => {
    expect(await direct('orders', 'use_points')).toEqual([`reads find OrderDao.xml:${line(xml, 'o.use_points')}`])
  }, 60_000)

  it('gives the configuration tables too, also of the older iBATIS', async () => {
    const { candidates } = JSON.parse((await ask(join(dir, 'store'), join(dir, 'app'), [['settings', {}]]))[0]!) as SettingTables
    expect(candidates.find(table => table.name === 'shop_setting')).toMatchObject({ why: ['never_written', 'name'], readBy: [{ name: 'load', file: 'src/main/resources/old/Setting.xml', line: 2 }] })
  }, 60_000)

  it('follows a change of a fragment, and of the script that makes a table, into the statements of other files', async () => {
    write({
      'src/main/resources/dao/StockDao.xml': SHOP['src/main/resources/dao/StockDao.xml'].replace('sku_stock', 'audit_note'),
      'db/shop.sql': `-- moved\n${SHOP['db/shop.sql']}`,
    })
    expect(make()).toMatchObject({ type: 'done', mode: 'update', changed: true })
    expect(await direct('audit_note')).toEqual([`reads find OrderDao.xml:${line(xml, 'StockDao.joined')}`])
    expect((await direct('sku_stock')).filter(row => row.includes('OrderDao'))).toEqual([])
    expect(await direct('orders')).toHaveLength(3)
  }, 60_000)
})
