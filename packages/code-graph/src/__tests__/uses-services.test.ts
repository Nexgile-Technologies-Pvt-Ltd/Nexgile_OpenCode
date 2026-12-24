/**
 * What uses a table that classes stand for, and a topic that services send messages through (`../host/uses.cjs`): no code
 * of theirs names the table in SQL, and the topic is in no file.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { UsesArguments, UsesOfThing } from '../index.ts'
import { ask, build, hasNode } from './helpers.ts'

const SHOP = {
  'db/tables.sql': `CREATE SCHEMA accounting;
CREATE TABLE accounting."order" (order_id TEXT PRIMARY KEY);
CREATE TABLE accounting.orderitem (item_id TEXT, quantity INT);
CREATE TABLE archive.orderitem (item_id TEXT);
CREATE TABLE loans (loan_id TEXT);
CREATE TABLE members (member_id TEXT);
CREATE TABLE stars (star_id TEXT);
CREATE TABLE planets (planet_id TEXT);
`,
  'accounting/Entities.cs': `using System.ComponentModel.DataAnnotations.Schema;
namespace Accounting;

[Table("orderitem", Schema = "accounting")]
[PrimaryKey(nameof(ItemId))]
internal class OrderItemEntity
{
    public required string ItemId { get; set; }
    public required int Quantity { get; set; }
}

[Table("order", Schema = "accounting")]
internal class OrderEntity
{
    [Column("order_id")]
    public required string Id { get; set; }
}
`,
  'accounting/Consumer.cs': `using Confluent.Kafka;
namespace Accounting;

internal class Consumer
{
    private const string TopicName = "orders";
    private IConsumer<string, byte[]> _consumer;

    public void Run()
    {
        _consumer.Subscribe(TopicName);
        ProcessMessage("1");
    }

    private void ProcessMessage(string id)
    {
        var item = new OrderItemEntity { ItemId = id, Quantity = 1 };
    }
}
`,
  'lending/Loan.java': `package lending;

import jakarta.persistence.Entity;
import jakarta.persistence.Table;

@Entity(name = "members")
@Table(
    name = "loans",
    schema = "public")
public class Loan {
  private String loanId;
}
`,
  'refunds/src/main/java/refunds/RefundController.java': `package refunds;

import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/refunds")
public class RefundController {
  @GetMapping(path = "/{id}")
  public String refund(@PathVariable String id) { return amount(id); }

  private String amount(String id) { return id; }
}
`,
  'gateway/src/main/resources/application.yml': `server:
  port: 18888
spring:
  application:
    name: gateway
  cloud:
    gateway:
      routes:
        - id: refunds
          uri: lb://refunds
          predicates:
            - Path=/api/v1/refunds/**
`,
  'gateway/pom.xml': '<project><artifactId>gateway</artifactId><dependencies><dependency><groupId>org.springframework.cloud</groupId><artifactId>spring-cloud-starter-gateway</artifactId></dependency></dependencies></project>',
  'refunds/src/main/resources/application.yml': `spring:
  application:
    name: refunds
`,
  'docker-compose.yml': `services:
  gateway:
    build: gateway
    ports: ["18888:18888"]
  refunds:
    build: refunds
  site:
    build: site
    ports: ["8080:8080"]
`,
  'site/nginx.conf': `http {
  server {
    listen 8080;
    location /api/v1/ {
      proxy_pass http://gateway:18888;
    }
  }
}
`,
  'site/refund.js': `function askRefund(id) {
  return fetch("/api/v1/refunds/" + id);
}
`,
  'site/stations.js': `function deleteStation(id) {
  return fetch("/api/v1/stations/" + id, { method: "DELETE" });
}
`,
  'cobol/BILLING.cbl': `       IDENTIFICATION DIVISION.
       PROGRAM-ID. BILLING.
       DATA DIVISION.
       WORKING-STORAGE SECTION.
           COPY BILLREC.
       PROCEDURE DIVISION.
       MAIN-PARA.
           MOVE 1 TO BILL-TOTAL.
           GOBACK.
`,
  'cobol/billrec.cpy': `       01  BILL-RECORD.
           03 BILL-TOTAL              PIC 9(6).
`,
  'delays/Delay.java': `package delays;

import jakarta.persistence.*;

@Table(name = "trip_delays", schema = "rail")
@Entity
public class Delay {
  @Id private String id;
  private int minutes;
}
`,
  'delays/DelayReason.java': `package delays;

import jakarta.persistence.*;

@Entity(name = "why")
@Table(indexes = {@Index(name = "reason_idx", columnList = "words")}) // name = "old_reasons"
public class DelayReason {
  @Id private String id;
  private String words;
}
`,
  'delays/DelayService.java': `package delays;

public class DelayService {
  public Delay late() { return new Delay(); }
}
`,
  'web/member.ts': `import { Entity } from 'typeorm'

@Entity({ name: 'members' })
export class Member {
  id = ''
}
`,
  'stars/models.py': `from django.db import models
from sqlalchemy.orm import DeclarativeBase


class Star(DeclarativeBase):
    __tablename__ = "stars"


class Planet(models.Model):
    class Meta:
        db_table = 'planets'
`,
  'checkout/main.go': `package main

import "github.com/IBM/sarama"

type checkout struct{ producer sarama.AsyncProducer }

func (cs *checkout) send(message []byte) {
	msg := sarama.ProducerMessage{
		Topic: "orders",
		Value: sarama.ByteEncoder(message),
	}
	cs.producer.Input() <- &msg
}
`,
}

describe.skipIf(!hasNode)('what uses a table of a mapped class, and a topic', () => {
  let dir: string
  let root: string
  let store: string
  const uses = async (...questions: UsesArguments[]) => (await ask(store, root, questions.map(question => ['uses', { ...question }]))).map(text => JSON.parse(text) as UsesOfThing)
  const lines = (answer: UsesOfThing) => answer.rows.map(row => `${row.steps} ${row.how} ${row.what} ${row.name} ${row.file}:${row.line}${row.through ? ` through ${row.through}` : ''}`).sort()

  beforeAll(() => {
    dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'code-graph-services-')))
    root = join(dir, 'project')
    store = join(dir, 'store')
    for (const [path, text] of Object.entries(SHOP)) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), text)
    }
    expect(build({ root, store }).last.type).toBe('done')
  }, 60_000)
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('the class that stands for a table uses it, and so does the code that makes one of it', async () => {
    const [item, order] = await uses({ symbol: 'accounting.orderitem' }, { symbol: 'accounting.order' })
    expect(lines(item!)).toEqual([
      '1 uses class OrderItemEntity accounting/Entities.cs:4',
      '2 calls method ProcessMessage accounting/Consumer.cs:17 through OrderItemEntity',
      '3 calls method Run accounting/Consumer.cs:12 through ProcessMessage',
    ])
    expect(lines(order!)).toEqual(['1 uses class OrderEntity accounting/Entities.cs:12'])
  }, 60_000)

  it('a table of the same name in another schema is not the one the class says', async () => {
    const [archive] = await uses({ symbol: 'archive.orderitem' })
    expect(archive!.target).toMatchObject({ what: 'table', line: 4 })
    expect(archive!.rows).toEqual([])
  }, 60_000)

  it('Java, TypeScript and Python say it in their own way; the name of an entity of Java is not its table', async () => {
    const [loans, members, stars, planets] = await uses({ symbol: 'loans' }, { symbol: 'members' }, { symbol: 'stars' }, { symbol: 'planets' })
    expect(lines(loans!)).toEqual(['1 uses class Loan lending/Loan.java:7'])
    expect(lines(members!)).toEqual(['1 uses class Member web/member.ts:3'])
    expect(lines(stars!)).toEqual(['1 uses class Star stars/models.py:6'])
    expect(lines(planets!)).toEqual(['1 uses class Planet stars/models.py:11'])
  }, 60_000)

  it('a table that no script creates and no SQL names is found by the class that stands for it', async () => {
    const [bare, whole, minutes, other] = await uses({ symbol: 'trip_delays' }, { symbol: 'RAIL.Trip_Delays' }, { symbol: 'trip_delays', column: 'minutes', steps: 1 }, { symbol: 'archive.trip_delays' })
    expect(bare!.target).toMatchObject({ name: 'rail.trip_delays', what: 'undeclared', file: null })
    expect(lines(bare!)).toEqual([
      '1 uses class Delay delays/Delay.java:5',
      '2 calls method late delays/DelayService.java:4 through Delay',
    ])
    expect(lines(whole!)).toEqual(lines(bare!))
    expect(lines(minutes!)).toEqual(['1 uses class Delay delays/Delay.java:9'])
    expect(other!.target).toBeNull()
  }, 60_000)

  it('a class of Java whose mark names no table has the one that Hibernate makes of its name, and not the name of an index', async () => {
    const [table, asClass, index, comment, forQueries] = await uses({ symbol: 'delay_reason' }, { symbol: 'DelayReason' }, { symbol: 'reason_idx' }, { symbol: 'old_reasons' }, { symbol: 'why' })
    expect(table!.target).toMatchObject({ name: 'delay_reason', what: 'undeclared', file: null })
    expect(lines(table!)).toEqual(['1 uses class DelayReason delays/DelayReason.java:5'])
    expect(asClass!.target).toMatchObject({ name: 'DelayReason', what: 'class' })
    for (const none of [index!, comment!, forQueries!]) expect(none).toMatchObject({ target: null, matchesTotal: 0 })
  }, 60_000)

  it('the route of a proxy for everything below an address ends the chain: who calls it may want any of what is behind it', async () => {
    const [amount] = await uses({ symbol: 'amount', steps: 5 })
    const said = lines(amount!)
    expect(said.filter(line => line.includes('site/refund.js'))).toHaveLength(1)
    expect(said.some(line => line.includes('ANY /api/v1/refunds/**'))).toBe(true)
    expect(said.filter(line => line.includes('stations.js'))).toEqual([])
  }, 60_000)

  it('a copy member is found by its name, without the ending of its file', async () => {
    const [member] = await uses({ symbol: 'BILLREC' })
    expect(member!.target).toMatchObject({ name: 'billrec.cpy', what: 'file', file: 'cobol/billrec.cpy' })
    expect(lines(member!).map(line => line.split(' ').pop())).toContain('cobol/BILLING.cbl:8')
  }, 60_000)

  it('a column of such a table: the class whose lines hold its name', async () => {
    const [quantity, none] = await uses({ symbol: 'accounting.orderitem', column: 'quantity', steps: 1 }, { symbol: 'accounting.orderitem', column: 'price', steps: 1 })
    expect(lines(quantity!)).toEqual(['1 uses class OrderItemEntity accounting/Entities.cs:9'])
    expect(none!.rows).toEqual([])
    expect(none!.column).toMatchObject({ name: 'price', without: 1 })
  }, 60_000)

  it('a topic has no file: who sends to it and who receives from it', async () => {
    const [orders] = await uses({ symbol: 'orders' })
    expect(orders!.target).toEqual({ match: 'kafka://orders:1', name: 'orders', what: 'topic', file: null, line: null, in: null, places: 1 })
    expect(lines(orders!).filter(line => line.startsWith('1 '))).toEqual(['1 reads method Run accounting/Consumer.cs:11', '1 writes method send checkout/main.go:8'])
  }, 60_000)
})
