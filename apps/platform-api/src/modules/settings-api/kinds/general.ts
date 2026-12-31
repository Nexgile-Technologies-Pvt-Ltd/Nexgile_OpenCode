/** Settings: General. */
import { lockOrganization, only } from '../driver.ts'

export const general = [
  only('organization', {
    read: 'orgs.get',
    write: 'orgs.update',
    async get(c) {
      const { org } = await c.call('orgs.get')
      return { value: { name: org.name, slug: org.slug }, about: { id: org.id, createdAt: org.createdAt, isPersonal: org.personal === true } }
    },
    set: (c, value, was) => c.call('orgs.update', { body: { ...(value.name !== was.value.name && { name: value.name }), ...(value.slug !== was.value.slug && { slug: value.slug }) } }),
    lock: lockOrganization,
  }),
  only('time-zone', { read: 'orgs.timeZone.get', write: 'orgs.timeZone.set', get: async (c) => ({ value: await c.call('orgs.timeZone.get') }), set: (c, value) => c.call('orgs.timeZone.set', { body: value }) }),
  only('language', { read: 'orgs.language.get', write: 'orgs.language.set', get: async (c) => ({ value: await c.call('orgs.language.get') }), set: (c, value) => c.call('orgs.language.set', { body: value }) }),
  only('messages', { read: 'orgs.push.get', write: 'orgs.push.set', get: async (c) => ({ value: await c.call('orgs.push.get') }), set: (c, value) => c.call('orgs.push.set', { body: value }) }),
]
