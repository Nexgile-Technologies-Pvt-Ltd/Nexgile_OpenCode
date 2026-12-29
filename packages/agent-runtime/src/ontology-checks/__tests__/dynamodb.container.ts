/** The map of the DynamoDB of AWS for a developer's machine: `bun run test:databases dynamodb`. */
import { startDynamoOfAws } from '../../testing/dynamodb.ts'
import { dynamoMapTests } from './dynamo-map-tests.ts'

dynamoMapTests('the DynamoDB of AWS for a machine', startDynamoOfAws)
