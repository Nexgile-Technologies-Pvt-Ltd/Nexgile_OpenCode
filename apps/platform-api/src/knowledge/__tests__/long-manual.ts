/**
 * TRC-8: a made-up manual of 30 chapters, about 5,000 characters each, whose rule on used items stands in ten of them, each with
 * a value of its own. For the skill harness, the nightly run with a real model and the browser test.
 */
export const MANUAL_NAME = 'Returns manual'
export const MANUAL_CHAPTERS = [
  'Austria', 'Belgium', 'Bulgaria', 'Croatia', 'Cyprus', 'Czechia', 'Denmark', 'Estonia', 'Finland', 'France',
  'Germany', 'Greece', 'Hungary', 'Iceland', 'Ireland', 'Italy', 'Latvia', 'Liechtenstein', 'Lithuania', 'Luxembourg',
  'Malta', 'Netherlands', 'Norway', 'Poland', 'Portugal', 'Romania', 'Slovakia', 'Slovenia', 'Spain', 'Sweden',
] as const // i18n-allow: a test manual

/** The chapters that say something of used items, with the days a customer has. */
export const USED_ITEM_DAYS: Readonly<Record<string, number>> = { Austria: 11, Croatia: 12, Denmark: 13, France: 15, Greece: 16, Ireland: 17, Latvia: 18, Malta: 19, Poland: 21, Spain: 22 }

const DESKS = ['front desk', 'post room', 'packing table', 'stock room', 'accounts desk', 'night shift'] as const
const filler = (country: string, part: string, sentences: number): string =>
  Array.from({ length: sentences }, (_, i) => `In ${country} the ${DESKS[(i + part.length) % DESKS.length]} writes ${part} number ${i + 1} into the day list, checks the label against the order and signs the sheet before the van leaves.`).join(' ')

/** Each chapter: the way of a parcel, what is refunded (with the rule on used items, in ten of them), and whom to ask. */
export const longManual = (): string =>
  `# ${MANUAL_NAME}\n\nHow each branch of the shop takes parcels back.\n\n${MANUAL_CHAPTERS.map((country) => {
    const days = USED_ITEM_DAYS[country]
    return [
      `## ${country}`,
      filler(country, 'parcel', 12),
      '### Refunds',
      ...(days ? [`A used item is taken back within ${days} days when it still has its box.`] : []),
      filler(country, 'refund', 12),
      '### Questions',
      filler(country, 'call', 6),
    ].join('\n\n')
  }).join('\n\n')}\n`
