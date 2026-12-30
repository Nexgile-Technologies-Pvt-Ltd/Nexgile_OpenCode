import type { Round } from '../round.ts'
import { always } from './help.ts'

/** Google Maps is only asked, so nothing is made and nothing is left behind. Each question costs what Google takes for it. */
export const googleMaps: Round = {
  asks: {
    start: { title: { en: 'An address from which somebody drives, with its town', de: 'Eine Adresse, von der jemand losfährt, mit dem Ort' }, example: 'Hafenstraße 4, Köln', pattern: '^\\S.{4,200}$' },
    end: { title: { en: 'An address to which somebody can drive from there', de: 'Eine Adresse, zu der jemand von dort fahren kann' }, example: 'Industriestraße 12, Siegburg', pattern: '^\\S.{4,200}$' },
  },
  there: {
    'find-address': ({ start }) => ({ address: start }),
    'find-places': { words: 'hotel' },
    'find-way': ({ start, end }) => ({ from: start, to: end }),
    'table-of-ways': ({ start, end }) => ({ from: [start], to: [end] }),
    'make-map-picture': ({ start, end }) => ({ places: [start, end], width: 200, height: 150 }),
    'read-address-of-place': ({ place }) => ({ place }),
    'read-height': ({ latitude, longitude }) => (latitude === undefined ? null : { places: [`${latitude}, ${longitude}`] }),
  },
  back: {},
  async run({ given, read, part, pick, at }) {
    const [from, to] = [given('start'), given('end')]
    const { place, latitude, longitude } = pick(await read('find-address', { address: from, language: 'en' }), always, 'an address that Google knows')
    const spot = `${latitude}, ${longitude}`
    await part(async () => {
      await read('read-address-of-place', { latitude, longitude, language: 'en' }, { has: { address: (one: unknown) => typeof one === 'string' && one !== '' } })
      await read('read-address-of-place', { place, language: 'en' })
      const near = pick(await read('find-places', { words: 'hotel', latitude, longitude, within: 50_000, language: 'en' }, { limit: 5 }), always, 'a hotel that is not too far away')
      await read('read-place', { place: near.place, language: 'en' }, { has: { place: near.place } })
    })
    await part(async () => {
      const way = await read('find-way', { from, to, leaveAt: at(24 * 60), withSteps: true, language: 'en' }, { has: { isFound: true } })
      await read('find-way', { from, to, arriveAt: at(24 * 60), by: 'train_and_bus', language: 'en' })
      await read('table-of-ways', { from: [from, to], to: [from, to] })
      await read('make-map-picture', { places: [from, to], line: way.line, width: 200, height: 150 })
    })
    await read('read-height', { places: [spot] })
    await read('read-time-zone', { latitude, longitude, language: 'en' })
  },
}
