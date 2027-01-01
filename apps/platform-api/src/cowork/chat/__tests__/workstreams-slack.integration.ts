/**
 * AUT-8 (#2355): a workstream that lives in a channel, with the made-up Slack and the real part of its workspace.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { setDefaultTimeout } from 'bun:test'
import { chatWorkstreamsSuite } from '../../../../test/helpers/chat-workstreams-suite.ts'
import { slackChat } from '../../../../test/helpers/slack-chat.ts'

setDefaultTimeout(60_000)
chatWorkstreamsSuite('wsslack', slackChat)
