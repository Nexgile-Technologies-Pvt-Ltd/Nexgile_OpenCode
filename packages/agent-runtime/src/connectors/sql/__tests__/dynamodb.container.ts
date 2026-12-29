/** The connector on the DynamoDB of AWS for a developer's machine: `bun run test:databases dynamodb`. The tests are those of `dynamodb.integration.ts`. */
import { startDynamoOfAws } from '../../../testing/dynamodb.ts'
import { dynamoTests } from './dynamo-tests.ts'

dynamoTests('the DynamoDB of AWS for a machine', startDynamoOfAws)
