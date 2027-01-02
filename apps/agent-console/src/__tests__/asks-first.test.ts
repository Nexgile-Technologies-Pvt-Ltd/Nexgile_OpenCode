/**
 * Whoever presses a button by mistake loses nothing: what nobody can bring back is asked about first. Each request that deletes or ends something is used
 * in a file that asks, or stands below with the reason why one press is right.
 */
import { expect, test } from 'bun:test'
import { Glob } from 'bun'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { API_ROUTES } from '../api/routes.ts'

const src = resolve(import.meta.dir, '..')
const ENDS = /(?:^|[._])(?:delete|erase|remove|revoke|take_back|has_left|forget|end|end_old|end_key|refuse_key|close|leave|withdraw|drop|renew_secret)(?:_|$)/
const ASKS = /<(?:ReasonDialog|Asking|Question|SayOf)\b|\bisAsked\b/

/** One press is right here. */
const AT_ONCE: Readonly<Record<string, string>> = {
  'sign_in.end': 'whoever signs out signs in again',
  'me.end_absence': 'whoever is not back after all says the days again',
  'alerts.give_back': 'whoever gives an alarm back can take it again',
  'quality.unmark': 'the mark can be set again',
  'sources.end_not_right': 'somebody has looked, and the next wrong one is told again',
  'knowledge_bases.drop_file': 'an upload that is not finished',
  'files.drop': 'an upload that is not finished',
  'approvals.take_back': 'the request is open again, and can be decided anew',
  'outside_page.take_back': 'the request is open again, and can be decided anew',
  'knowledge_bases.compare_no_more': 'the way can be compared again',
  'run_files.delete': 'the file can be made again from the same run',
  'run_questions.forget': 'the button says what it deletes, and the questions are gone after the night anyway',
  'kept_otherwise.end': 'when it is not put right after all, it is there again with the next action',
  'telemetry.hide_content': 'it can be shown again',
}

test('what nobody can bring back is asked about first', () => {
  const files = [...new Glob('**/*.{ts,tsx}').scanSync({ cwd: src })].filter((file) => !/__tests__|^i18n|^api/.test(file)).map((file) => ({ file, text: readFileSync(join(src, file), 'utf8') }))
  const used = Object.entries(API_ROUTES)
    .filter(([name, { method }]) => method !== 'GET' && (method === 'DELETE' || ENDS.test(name)))
    .map(([name]) => ({ name, files: files.filter(({ text }) => text.includes(`'${name}'`)) }))
    .filter((one) => one.files.length > 0)
  // the search itself finds them
  expect(used.length).toBeGreaterThan(50)
  const silent = used.filter((one) => one.files.every(({ text }) => !ASKS.test(text))).map(({ name }) => name)
  expect(silent.sort()).toEqual(Object.keys(AT_ONCE).sort())
})
