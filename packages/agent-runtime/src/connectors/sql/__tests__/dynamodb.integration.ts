/** The connector on a made-up DynamoDB (infra/dev/fake-warehouses/dynamodb.ts), which needs nothing on the machine. `dynamodb.container.ts` asks the program of AWS the same. */
import { dynamoTests } from './dynamo-tests.ts'

dynamoTests('a made-up DynamoDB', () => Promise.resolve({ stop: () => Promise.resolve() }))
