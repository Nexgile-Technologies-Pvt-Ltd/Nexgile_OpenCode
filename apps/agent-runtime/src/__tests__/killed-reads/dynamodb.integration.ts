/** On a made-up DynamoDB that signs and answers as the real one does (DAT-3, #2005). */
import { expect, test } from 'bun:test'
import { readsOnly, startDynamo } from '../../../../../infra/dev/fake-warehouses/dynamodb.ts'
import { expectNothingLostOrTwice } from './killed.ts'

test('killed at any place while 50 runs read a database: nothing is lost, and nothing happens twice', async () => {
  const fake = await startDynamo()
  try {
    await fake.run('CreateTable', { TableName: 'to_settle', KeySchema: [{ AttributeName: 'order_no', KeyType: 'HASH' }], AttributeDefinitions: [{ AttributeName: 'order_no', AttributeType: 'N' }], BillingMode: 'PAY_PER_REQUEST' })
    for (let orderNo = 1; orderNo <= 50; orderNo++) await fake.run('PutItem', { TableName: 'to_settle', Item: { order_no: { N: String(orderNo) }, amount: { N: `${orderNo}.25` } } })
    const { accessKeyId, secretAccessKey } = fake.keyFor('reads', readsOnly('to_settle'))
    fake.waits.ms = 60
    await expectNothingLostOrTwice({
      settings: { system: 'dynamodb', region: fake.api.region, host: '127.0.0.1', port: fake.port, tls: 'off', sign_in: 'access_key' },
      password: JSON.stringify({ access_key_id: accessKeyId, secret_access_key: secretAccessKey }),
      query: { table: 'to_settle', columns: { amount: 'amount' }, where: [{ column: 'order_no', is: 'equals', value: '${input.orderNo}' }] },
      amountOf: (orderNo) => `${orderNo}.25`,
    })
    // each order was read by its key: only the watch looks at the first few, for the fields that they have. And the table is as it was
    expect(fake.asked.filter(({ operation, body }) => operation === 'Scan' && !(Number(body.Limit) <= 100))).toEqual([])
    expect((await fake.run('Scan', { TableName: 'to_settle' })).Count).toBe(50)
  } finally {
    await fake.close()
  }
}, 240_000)
