/** The map of a made-up DynamoDB (infra/dev/fake-warehouses/dynamodb.ts). `dynamodb.container.ts` asks the program of AWS the same. */
import { dynamoMapTests } from './dynamo-map-tests.ts'

dynamoMapTests('a made-up DynamoDB', () => Promise.resolve({ stop: () => Promise.resolve() }))
