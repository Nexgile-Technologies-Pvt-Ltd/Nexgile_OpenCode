/** Made-up watches for the tests of this folder. */
import type { NumberGoal, NumberWatch, NumberWatchLook, NumberWatchTried } from '@nexgile/platform-client'
import { i18n } from '@nexgile/shared/i18n'

/** The numbers and the days as people of this language write them. The words stay English where a test has no others. */
export async function speak(language: string): Promise<void> {
  await i18n.changeLanguage(language)
  i18n.resolvedLanguage = language
}

export const look = (more: Partial<NumberWatchLook> = {}): NumberWatchLook => ({
  id: '0e000000-0000-4000-8000-000000000001', dueAt: '2027-01-10T07:00:00.000Z', endedAt: '2027-01-10T07:00:04.000Z', state: 'fine', from: '2027-01-09', to: '2027-01-09', value: '97.4', before: '96.1', rows: 412, sources: ['ERP'], nextTryAt: null, message: null, isOld: false, ...more,
})
export const watch = (more: Partial<NumberWatch> = {}): NumberWatch => ({
  id: '0a000000-0000-4000-8000-000000000001', number: { id: 'on-time', title: 'Orders delivered on time', unit: '%', noDays: null, hasRows: true }, days: 1, rule: { is: 'under', limit: '95' }, leastRows: null, twice: false, quietDays: 3,
  when: { days: [1, 2, 3, 4, 5, 6, 7] }, time: '07:00', timeZone: 'UTC', me: true, people: [], rooms: [], tasks: [], paused: null, nextAt: '2027-01-11T07:00:00.000Z', last: null, toldAt: null, quietUntil: null,
  version: 1, createdAt: '2027-01-09T12:00:00.000Z', ...more,
})
export const tried = (more: Partial<NumberWatchTried> = {}): NumberWatchTried => ({ from: '2027-01-09', to: '2027-01-09', value: '97.4', rows: 412, unit: '%', no: null, holds: false, isFew: false, sources: ['ERP'], notes: [], askedAt: '2027-01-10T12:00:00.000Z', ...more })
export const goal = (more: Partial<NumberGoal> = {}): NumberGoal => ({
  id: '0c000000-0000-4000-8000-000000000001', workspaceId: '0d000000-0000-4000-8000-000000000001', workstream: 'Less returns', path: '/agents/w/0d000000-0000-4000-8000-000000000001?route=projects%2Fproject%2Fless-returns&show=goal',
  way: 'over', target: 95, until: '2027-03-31', unit: '%', days: 7, isPaused: false, first: '88', value: '91.4', from: '2027-01-03', to: '2027-01-09', measuredAt: '2027-01-10T07:00:04.000Z', message: null, person: 'Olivia Owner', isOther: false, ...more,
})
