/**
 * USE-4 (#2468): a question for a number in a chat program, with the made-up Slack.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { setDefaultTimeout } from 'bun:test'
import { chatDataSuite } from '../../../../test/helpers/chat-data-suite.ts'
import { slackChat } from '../../../../test/helpers/slack-chat.ts'

setDefaultTimeout(60_000)
chatDataSuite('dataslack', slackChat, { hasPrograms: true, findsOwn: true })
