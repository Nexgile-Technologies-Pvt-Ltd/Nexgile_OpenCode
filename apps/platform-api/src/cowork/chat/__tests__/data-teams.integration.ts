/**
 * USE-4 (#2468): a question for a number in a chat program, with the made-up Microsoft Teams.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { setDefaultTimeout } from 'bun:test'
import { chatDataSuite } from '../../../../test/helpers/chat-data-suite.ts'
import { teamsChat } from '../../../../test/helpers/teams-chat.ts'

setDefaultTimeout(60_000)
chatDataSuite('datateams', teamsChat, { hasPrograms: false, findsOwn: false })
