import type { Round } from '../round.ts'
import { always } from './help.ts'

/** Nobody can book a date over the interface, so a person does it with the link that the check makes. */
export const calendly: Round = {
  // it holds until somebody books with it, and nobody can take it back
  lasts: ['make-link'],
  // a date goes when it is cancelled
  back: { date: ({ date }) => ['cancel-date', { date, reason: 'Nexgile check' }] },
  finds: {
    async date({ read, at, mark, seen }) {
      const found = []
      for (const one of await read('list-dates', { from: at(0), until: at(60 * 1_440), state: 'booked' })) {
        if (seen.has(one.date)) continue
        if ((await read('list-guests', { date: one.date })).some((guest: any) => guest.name.includes(mark))) found.push({ date: one.date })
        else seen.add(one.date)
      }
      return found
    },
  },
  async run({ read, change, make, person, gone, pick, at, mark }) {
    const types = await read('list-date-types', {})
    const { type } = pick(types, always, 'a kind of date')
    await read('find-free-times', { type, from: at(60), until: at(4 * 1_440) })
    const made = await make('make-link', { type }, { unnamed: 'a link for one booking has no name' })
    const words = { en: `Open this link and book any time with yourself, as "${mark}". The check cancels it.`, de: `Öffnen Sie diesen Link und buchen Sie irgendeine Zeit mit sich selbst, als „${mark}“. Die Prüfung sagt sie wieder ab.` }
    const { date } = await person('date', { words, link: made.link })
    // it was good for one date
    if (typeof date === 'string') await gone(made)
    await read('list-guests', { date })
    await change('cancel-date', { date, reason: 'Nexgile check' })
  },
}
