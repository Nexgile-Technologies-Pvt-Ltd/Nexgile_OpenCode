/** HubSpot in depth (ACT-7, #2141) against its made-up copy: what the tests of each part share. */
import { deskToken } from '../../../../../../../infra/dev/fake-apps/desk.ts'
import { madeUpWorld } from './world.ts'

export function hubspotWorld() {
  const world = madeUpWorld({ app: 'hubspot', service: 'hubspot', secretOf: person => deskToken('hubspot', person), person: 'mia' })
  const listed = (kind: string): Array<Record<string, string>> => world.state()[kind]
  const contact = (mail: string): string => String(listed('contacts').find(one => one.email === mail)!.id)
  return {
    world, listed, contact,
    /** What the customer has asked for: ten printers and a year of service. */
    deal: () => String(listed('deals')[0]!.id),
    /** A thousand people in the list `11`. */
    people: async (count = 1_000, list = '11'): Promise<string[]> => ((await world.apps.do('hubspot', 'people', { count, list })) as { contacts: string[] }).contacts,
    /** How many requests came since the last question, and how many records more than one batch has changed. */
    requests: async (): Promise<{ all: number; of: Record<string, number>; twice: number }> => {
      const { requests: of, twice } = (await world.apps.do('hubspot', 'requests', { again: true })) as { requests: Record<string, number>; twice: number }
      return { of, twice, all: Object.values(of).reduce((all, one) => all + one, 0) }
    },
  }
}
