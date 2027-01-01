/**
 * No text from outside stops the service (#2305). One thread answers everybody, and these readers get what somebody without an account sends: a visitor of a
 * customer's page with its public key, a monitoring tool, and every file before it is kept. `data:aaaa…` in one message of 128 KB held everybody up for a
 * minute, and in a text file of some megabytes for hours, because an expression looked at the same signs again from each of them.
 *
 * What to write instead stands in `packages/agent-spec/src/testing/slow-texts.ts`.
 */
import { credentialLines, credentialsInSheet, holdsMixedRun, passwordsSaidIn } from '@nexgile/shared/artifacts/secret-patterns'
import { findSecretsInContent, maskSecretLines } from '@nexgile/shared/artifacts/secret-check'
import { maskPersonalData } from '@nexgile/shared/personal-data'
import { slowOn } from '../../../../../packages/agent-spec/src/testing/slow-texts.ts'
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { holdsAddress } from '../../automations/note-rules.ts'
import { cleanMessage } from '../../code-index/store.ts'
import { commandIn, withoutCode } from '../../cowork/chat/words.ts'
import { homeCommandIn } from '../../cowork/chat/workstreams/words.ts'
import { placesIn } from '../../cowork/code-questions/references.ts'
import { hideIn, labelLine, safeLink } from '../../feedback/alarms/hide.ts'
import { readAlarms } from '../../feedback/alarms/read.ts'
import { sameAlarm, withoutNumbers } from '../../feedback/alarms/same.ts'
import { wordsOf } from '../../feedback/alarms/words.ts'
import { wordsOfMail } from '../../feedback/mail/words.ts'
import { errorsOf, metadataOf, withoutQueries } from '../../feedback/send.ts'
import { addressesOf, resultsOf, senderOf } from '../../knowledge/mail/sender.ts'
import { isPublicEmailDomain } from '../../modules/sso/public-email-domains.ts'
import { htmlToMarkdown, markdownHere } from '../../trackers/azure/texts.ts'
import { textThere as textToGitlab, thereAndBack as thereAndBackGitlab } from '../../trackers/gitlab/fields.ts'
import { issueTextHere } from '../../trackers/issue-texts.ts'
import { adfToMarkdown, renderedToMarkdown } from '../../trackers/jira/adf.ts'
import { thereAndBack as thereAndBackLinear } from '../../trackers/linear/texts.ts'

setDefaultTimeout(180_000)

/** What the keys of services begin with, each again and again with the signs that keep a run going. */
const KEYS = [
  'sk-', 'sk-ab-', 'glpat-', 'ATATT-', 'ngp_-', 'github_pat_', 'ghp_', 'xoxb-', 'AIza-', 'whsec_/', 'eyJaaaaaaaa-', 'eyJaaaaaaaa.', 'eyJaaaaaaaa.eyJaaaaaaaa-', 'Bearer a.', 'AKIA',
  'aws_secret_key=', 'aws_secret_key=a/', 'password=', 'password: ', 'api key is ', 'https://a:b@', 'hooks.slack.com/services/T',
  '-----BEGIN PRIVATE KEY-----', '-----BEGIN PRIVATE KEY-----\n', '-----END PRIVATE KEY-----\n', '-----BEGIN PRIVATE KEY-----\n-----END PRIVATE KEY-----\n',
  ['data:', 'a'], ['data:a/', 'a'], ['data:a', ';a'], ['password=', '"'], ['password=', '('], ['password', ' '], ['password', '_a'],
  ['-----BEGIN PRIVATE KEY-----\n', '+'], ['-----BEGIN PRIVATE KEY-----\n', '\\'], ['-----BEGIN PRIVATE KEY-----\nAAAAAAAAAAAAAAAAAAAA', ' '],
] as const
const ADDRESSES = ['http://', 'http://a?', 'http://a?:', 'http://a#b ', 'x://a@', 'a@', 'a@a.', 'a.', 'db.prod.', '1.', '10.0.0.', ':', 'a:', 'aa:', '00-', '::1', 'instance: a.', 'jan 1 ', '1/1/', '1:', '3 of '] as const

describe('a text from outside', () => {
  test('is looked through for credentials and personal data in one go', () => {
    expect(slowOn({
      credentialLines, credentialsInSheet, findSecretsInContent, holdsMixedRun, passwordsSaidIn, maskSecretLines: (text) => maskSecretLines(text, undefined, { named: true }),
      maskPersonalData: (text) => maskPersonalData(text),
    }, [...KEYS, ...ADDRESSES])).toEqual([])
  })

  test('is read in one go as feedback of a visitor and as an alarm', () => {
    const alarm = (fields: Record<string, unknown>) => {
      const read = readAlarms(fields)
      return read.ok ? read.alarms.map((a) => [wordsOf(a), sameAlarm(read.tool, a)]) : null
    }
    expect(slowOn({
      withoutQueries, errorsOf: (text) => errorsOf([{ message: text, place: text }]), metadataOf: (text) => metadataOf({ page: text, version: text, device: text, language: text }),
      hideIn, labelLine: (text) => labelLine('instance', text, 200), 'labelLine, the name': (text) => labelLine(text, 'a', 200), safeLink, withoutNumbers,
      'our own form': (text) => alarm({ name: text, text, link: text, labels: { a: text } }),
      Alertmanager: (text) => alarm({ alerts: [{ labels: { alertname: text, job: text }, annotations: { description: text }, generatorURL: text }] }),
      Datadog: (text) => alarm({ alert_title: text, body: text, tags: text, alert_scope: text }),
      Sentry: (text) => alarm({ action: 'triggered', data: { event: { title: text, culprit: text, url: text, tags: [text] } } }),
      PagerDuty: (text) => alarm({ event: { event_type: 'incident.triggered', data: { title: text, incident_key: text, body: { details: text } } } }),
    }, [...KEYS, ...ADDRESSES])).toEqual([])
  })

  test('is read in one go as an email', () => {
    const bytes = new TextEncoder()
    expect(slowOn({
      'the subject': (text) => wordsOfMail(text, 'a'), 'the words': (text) => wordsOfMail('a', text), addressesOf, resultsOf: (text) => resultsOf(`mx; spf=pass ${text}`.slice(0, 8000)),
      'who sent it': (text) => senderOf(bytes.encode(`From: ${text}\r\nTo: ${text}\r\n${text}\r\n\r\n${text}`), 'a@b.test'), isPublicEmailDomain,
    }, ['"\\', '\\"', '"a', '<', '<> ', 'a,', 'a:', '(', 'a.', 're: ', '> ', '-- \n'])).toEqual([])
  })

  test('is read in one go as an issue and as a message of a chat', () => {
    expect(slowOn({
      issueTextHere: (text) => issueTextHere(text), thereAndBackLinear, textToGitlab, thereAndBackGitlab, 'Azure, HTML': htmlToMarkdown, 'Azure, Markdown': markdownHere,
      'Jira, one line': adfToMarkdown, 'Jira, HTML': renderedToMarkdown,
      withoutCode, commandIn, homeCommandIn, placesIn, holdsAddress, cleanMessage,
    }, ['**a', '![', '![a](', '![a]((a)', '<a ', '<a class="user-hover" ', '<a class="user-hover">', '<a data-vss-mention="version:2.0', '<a data-vss-mention="version:2.0">', '<img ', '<p ', '<p> ', '```\n', '~~~', '~~~\n', 'a\n', '- ', '/a ', '\\/a\n'])).toEqual([])
  })
})
