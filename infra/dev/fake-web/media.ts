/** News, pictures and videos of the made-up web (APP-4, #2149), for the searches that find more than pages. */
import type { Listed } from './core.ts'
import { CUSTOMS, OUTSIDE, POST } from './pages.ts'

export type Medium = 'news' | 'pictures' | 'videos'
export interface ListedMedium extends Listed {
  by: string
  /** Its publisher lets no program use it. */
  isClosedToPrograms?: true
  picture?: { address: string; width: number; height: number }
  length?: string
}

const news = (address: string, title: string, changed: string, text: string, by: string, more: Partial<ListedMedium> = {}): ListedMedium => ({ address: `https://${address}`, title, text, changed, language: 'en', by, ...more })
const picture = (page: string, title: string, by: string, at: string, width: number, height: number): ListedMedium =>
  ({ address: `https://${page}`, title, text: title, changed: null, language: 'en', by, picture: { address: `https://${at}`, width, height } })

export const MEDIA: Readonly<Record<Medium, readonly ListedMedium[]>> = {
  news: [
    news(`${CUSTOMS}/news/strike`, 'Strike at the customs office Hamburg', '2027-01-30T06:00:00Z', 'The customs office Hamburg stays closed on Monday, because its people are on strike.', 'Customs newsroom'),
    news(`${CUSTOMS}/news/new-hall`, 'A new hall for customs in Hamburg', '2026-11-02T09:00:00Z', 'Customs in Hamburg has moved into a new hall.', 'Customs newsroom'),
    news(`${POST}/news/holidays`, 'Parcels from Hamburg over the holidays', '2026-12-20T12:00:00Z', 'Parcels to customs in Hamburg take four days over the holidays.', 'The post'),
    news(`${POST}/news/closed`, 'Hamburg customs, for people only', '2027-01-29T12:00:00Z', 'Only people may read this.', 'The post', { isClosedToPrograms: true }),
    news(`${OUTSIDE}/news`, 'Customs Hamburg closed for ever', '2027-01-31T12:00:00Z', 'Customs Hamburg is closed for ever, some say.', 'Elsewhere'),
  ],
  pictures: [
    picture(`${CUSTOMS}/offices/hamburg`, 'The customs office Hamburg from the street', CUSTOMS, `${CUSTOMS}/pictures/hamburg-street.jpg`, 1600, 900),
    picture(`${CUSTOMS}/offices/hamburg`, 'The customs hall in Hamburg', CUSTOMS, `pictures.example.test/hall.jpg`, 800, 600),
    picture(`${OUTSIDE}/hamburg`, 'Customs Hamburg at night', OUTSIDE, `${OUTSIDE}/night.jpg`, 640, 480),
  ],
  videos: [
    { ...news(`${CUSTOMS}/videos/declare`, 'How to declare a parcel at customs in Hamburg', '2027-01-15T08:00:00Z', 'Three steps at the counter in Hamburg.', 'Customs'), length: '03:25' },
    { ...news(`${POST}/videos/tour`, 'A tour through the parcel hall Hamburg', '2025-06-01T08:00:00Z', 'Where a parcel for customs waits.', 'The post'), length: '12:30' },
    { ...news(`${OUTSIDE}/video`, 'Customs Hamburg, the film', '2027-01-20T08:00:00Z', 'A film about customs.', 'Elsewhere'), length: '1:02:00' },
  ],
}
