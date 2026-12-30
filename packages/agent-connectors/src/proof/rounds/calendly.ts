import type { Round } from '../round.ts'
import { always } from './help.ts'

/** Nobody can book a date over the interface, so a person does it with the link that the check makes. */
export const calendly: Round = {
  // a date goes when it is cancelled
  back: { date: ({ date }) => ['cancel-date', { date, reason: 'Nexgile check' }] },
  async run({ read, change, make, person, brought, gone, pick, at }) {
    const types = await read('list-date-types', {})
    const { type } = pick(types, always, 'a kind of date')
    await read('find-free-times', { type, from: at(60), until: at(4 * 1_440) })
    const made = await make('make-link', { type }, { unnamed: 'a link for one booking has no name' })
    const dates = (): Promise<any[]> => read('list-dates', { from: at(0), until: at(60 * 1_440), state: 'booked' })
    const before = new Set((await dates()).map(({ date }) => date))
    const words = { en: 'Open this link and book any time with yourself, as "Nexgile check". The check cancels it.', de: 'Öffnen Sie diesen Link und buchen Sie irgendeine Zeit mit sich selbst, als „Nexgile check“. Die Prüfung sagt sie wieder ab.' }
    const date = await person({ words, link: made.link }, async () => {
      for (const { date } of (await dates()).filter((one) => !before.has(one.date))) if ((await read('list-guests', { date })).some((guest: any) => /nexgile check/i.test(guest.name))) return date
    })
    await brought('date', { date })
    // it was good for one date
    if (typeof date === 'string') await gone(made)
    await read('list-guests', { date })
    await change('cancel-date', { date, reason: 'Nexgile check' })
  },
}
