/**
 * DOR-5 (#2310): what every chat program has to do, with Slack: an app that is made from our file in the made-up Slack, and what it sends there.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { setDefaultTimeout } from 'bun:test'
import { chatProgramSuite } from '../../../../test/helpers/chat-program-suite.ts'
import { slackChat } from '../../../../test/helpers/slack-chat.ts'

setDefaultTimeout(60_000)
chatProgramSuite('slack', slackChat)
