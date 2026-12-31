import { about, type Round } from '../round.ts'
import { always, has, mondayAfter } from './help.ts'

export const workday: Round = {
  asks: {
    mail: { title: { en: 'The mail address of a test person. The check asks for a day off for them and takes the request back', de: 'Die Mail-Adresse einer Testperson. Die Prüfung beantragt für sie einen freien Tag und zieht den Antrag zurück' }, example: 'mia@example.com', pattern: '^\\S+@\\S+$' },
    report: { title: { en: 'A report that a program may read, with its owner. Leave it empty when there is none', de: 'Ein Bericht, den ein Programm lesen darf, mit seinem Eigentümer. Leer lassen, wenn es keinen gibt' }, example: 'oowner/Headcount_by_Unit', pattern: '^[^/\\s]+/[^/\\s]+$' },
  },
  back: { 'ask-absence': ({ request }) => ['withdraw-absence', { request }] },
  async run(here) {
    const { given, read, make, change, gone, start, choices, part, pick, mark, day } = here
    const { person } = pick(await read('find-people', { mail: given('mail') }), always, 'a person with this mail address')
    const { unit, manager } = await read('read-person', { person }, { has: { person } })
    await part(async () => void (await read('find-team', { person: manager }, { has: has('person', person) })))
    await part(async () => {
      const { name } = await read('read-unit', { unit })
      await read('find-units', { words: name }, { has: has('unit', unit) })
    })
    await choices('process')
    await part(async () => {
      const from = mondayAfter(60, here)
      const { type } = pick(await read('find-absence-types', { person, on: from }), (one: any) => one.kind === 'time_off' && !one.needsReason, 'a kind of day off that needs no reason')
      await read('find-balances', { person, on: from })
      const asked = await make('ask-absence', { person, type, from, to: from, comment: mark })
      const { request } = asked
      await read('read-request', { request }, { has: { person } })
      await read('find-absences', { person, from: day(30), to: day(90) }, { has: about(request, (all: any[]) => all.some((one) => one.from <= from)) })
      await start('request-started', { person }, { request }, { within: '2m' })
      await change('withdraw-absence', { request, comment: mark }, { has: { state: 'withdrawn' } })
      await gone(asked)
      await start('request-finished', { person }, { request, state: 'withdrawn' }, { within: '2m' })
    })
    await read('read-report', { report: given('report') }, { limit: 5 })
  },
}
