/**
 * The webhook of a channel on a developer's machine (AUT-6): `hooks.slack.com` answers from the made-up Slack (`infra/dev/fake-apps/slack.ts`), which has an incoming webhook for each of
 * its channels, and every other address is the real one. Only with `CHAT_PROGRAMS_FAKE_URL`, which the configuration refuses outside development and test.
 */
import { lookup } from 'node:dns/promises'
import type { FetchRules } from '../knowledge/connections/session.ts'

const HOST = 'hooks.slack.com'
/** A public address (of example.com's range, never called): the fake's own is this machine's, which the rules refuse. */
const SHOWN_ADDRESS = '93.184.215.14'

export function madeUpWebhooks(at: string): FetchRules {
  return {
    resolve: async (host) => (host === HOST ? [SHOWN_ADDRESS] : (await lookup(host, { all: true, verbatim: true })).map(({ address }) => address)),
    fetch(input, init) {
      const url = new URL(input)
      return url.hostname === HOST ? fetch(`${at.replace(/\/+$/, '')}/${HOST}${url.pathname}${url.search}`, init) : fetch(input, init)
    },
  }
}
