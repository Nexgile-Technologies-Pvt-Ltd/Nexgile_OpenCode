/**
 * SWI-2: the steps of a try name buttons and pages of the product. A person who follows them has to find each one under this name, so every
 * step says here which texts of the screens it names, and a renamed button makes this red instead of leading somebody to nothing.
 */
import { expect, test } from 'bun:test'
import { TRY_PLACES } from '@nexgile/platform-client'
import words from '../../../../../../packages/shared/src/i18n/locales/en.json'
import { en, i18n } from '../../__tests__/fixtures'
import { OWN_STEPS, stepKeys } from '../tries-model'

const KNOWLEDGE = 'specs.project.tabs.knowledge'
const CONNECTIONS = ['web.settings.connections.title', 'web.settings.connections.connectTitle']
const CHOOSE = ['specs.knowledge.org.title', 'specs.knowledge.where.choose', 'specs.knowledge.choose.title', 'specs.knowledge.choose.count']
const SYNC = [KNOWLEDGE, 'specs.knowledge.sources.syncNow', 'specs.tries.check']
/** Each text of a step that names something of the product, and what it names. */
const NAMED: Readonly<Record<string, readonly string[]>> = {
  'step.folders.connect.here': CONNECTIONS,
  'step.folders.choose.here': CHOOSE,
  'step.folders.copy.here': ['specs.knowledge.choose.start'],
  'step.folders.change.here': SYNC,
  'step.folders.delete.here': ['specs.knowledge.sources.syncNow', 'specs.tries.check'],
  'step.notion.choose.here': CHOOSE,
  'step.notion.copy.here': ['specs.knowledge.readers.people', 'specs.knowledge.choose.start'],
  'step.threads.connect.here': CONNECTIONS,
  'step.threads.save.here': [KNOWLEDGE],
  'step.threads.change.here': SYNC,
  'step.threads.leave.here': SYNC,
  'step.mail.address.here': [KNOWLEDGE, 'specs.knowledge.mail.make', 'specs.knowledge.mail.title'],
  'step.mail.arrive.here': ['specs.tries.check'],
  'step.mail.attached.here': ['specs.tries.check'],
  'step.mail.quotes.here': [KNOWLEDGE],
  'step.meetings.connect.here': CONNECTIONS,
  'step.meetings.sign_in.here': [KNOWLEDGE, 'specs.knowledge.arrivals.title'],
  'step.meetings.choose.here': ['specs.knowledge.arrivals.place.choose'],
  'step.meetings.not_chosen.here': [KNOWLEDGE],
  'step.meetings.take_away.here': ['specs.tries.check'],
  'step.recordings.upload.here': [KNOWLEDGE, 'specs.knowledge.tree.add.files'],
  'step.recordings.deleted.here': ['specs.knowledge.org.title'],
  'step.recordings.right_words.here': [KNOWLEDGE],
  'why.not_copied.first': ['specs.knowledge.choose.start'],
  'why.changed.first': ['specs.knowledge.sources.syncNow'],
  'why.no_mail.first': [KNOWLEDGE],
  'why.mail_large.second': ['specs.knowledge.org.title'],
  'why.nothing_connected.second': ['web.settings.connections.connect'],
  'why.paused.first': ['web.settings.connections.pause', 'web.settings.connections.title', 'web.settings.connections.resume'],
  'why.sign_in.first': ['specs.knowledge.arrivals.title'],
  'why.chat_member.second': ['web.account.title', 'web.account.profile.heading'],
  'why.mail_member.second': ['web.account.title', 'web.account.profile.heading'],
  'why.deleted_for_good.third': ['web.privacy.org.title'],
  'why.file_failed.third': [KNOWLEDGE],
  'wrong.waits_for_you': [KNOWLEDGE, 'specs.knowledge.arrivals.title'],
}
/** They press a button of another system, or of nothing: "Nothing to press", "the last button of the dialog". */
const NO_NAME: ReadonlySet<string> = new Set(['why.nothing_chosen.second'])

test('each button and page that a step names stands on the screen under this name', () => {
  for (const [key, names] of Object.entries(NAMED)) {
    const text = en(`specs.tries.${key}`)
    for (const name of names) expect([key, name, i18n.exists(name), text.includes(en(name))]).toEqual([key, name, true, true])
  }
})

test('no step names something that is not looked at here', () => {
  const texts = Object.entries(words as Record<string, string>).filter(([key]) => /^specs\.tries\.(step\..*\.here|why\.|wrong\.)/.test(key))
  const naming = texts.filter(([, text]) => /\b([Pp]ress(ed)?|button|Settings|Knowledge)\b/.test(text.replace(/Nothing to press( here)?\./, ''))).map(([key]) => key.slice('specs.tries.'.length))
  expect(naming.length).toBeGreaterThan(20)
  expect(naming.filter((key) => !(key in NAMED) && !NO_NAME.has(key))).toEqual([])
})

test('a step that is another thing at one system has words of its own there, and they are used', () => {
  const own = Object.entries(OWN_STEPS).flatMap(([place, steps]) => steps.flatMap((step) => [`specs.tries.step.${place}.${step}.title`, `specs.tries.step.${place}.${step}.here`]))
  expect(own.filter((key) => !i18n.exists(key))).toEqual([])
  expect(stepKeys('notion', 'same_people').here).toBe('specs.tries.step.notion.same_people.here')
  expect(stepKeys('notion', 'connect').here).toBe('specs.tries.step.folders.connect.here')
  expect(stepKeys('sharepoint', 'same_people').here).toBe('specs.tries.step.folders.same_people.here')
  const places = TRY_PLACES.filter((place) => Object.keys(words).some((key) => key.startsWith(`specs.tries.step.${place}.`)))
  // `mail` and `recordings` are the names of their kind, too
  expect(places.filter((place) => place !== 'mail' && place !== 'recordings')).toEqual(Object.keys(OWN_STEPS) as typeof places)
})
