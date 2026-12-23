/** SRC-10 (#913), tests: access lists that Samba made (fixtures/descriptors.json), and a directory that is a table. */
import { ConnectorError } from '../../platform-api/src/knowledge/connectors/connector.ts'
import { COMPANY, type GroupRead, type SourceGroup, type SourcePerson, type SourcePrincipal } from '../../platform-api/src/knowledge/connectors/readers.ts'
import { idOfSid, sidOfId, type Directory } from '../src/directory.ts'
import descriptors from './fixtures/descriptors.json'

export const DOMAIN = 'S-1-5-21-1111111111-2222222222-3333333333'
export const sidNumbered = (number: number): string => `${DOMAIN}-${number}`

export function listNamed(name: string): Uint8Array {
  const found = (descriptors as Record<string, { bytes: string }>)[name]
  if (!found) throw new Error(`no access list "${name}"`)
  return new Uint8Array(Buffer.from(found.bytes, 'hex'))
}

export const personNumbered = (number: number, name: string): SourcePerson => ({ kind: 'person', externalId: idOfSid(sidNumbered(number)), address: `${name}@example.test`, signIn: `${name}@example.test` })
export const groupNumbered = (number: number, name: string): SourceGroup => ({ kind: 'group', externalId: idOfSid(sidNumbered(number)), name })

export interface MadeUpDirectory extends Directory {
  /** How often each thing was asked for. */
  asked: string[]
  /** Nobody answers. */
  away: boolean
}

/** `groups`: whom each group holds. */
export function madeUpDirectory(people: readonly SourcePerson[], groups: ReadonlyMap<SourceGroup, readonly SourcePrincipal[]>): MadeUpDirectory {
  const everybody = [...people, ...groups.keys()]
  const from: MadeUpDirectory = {
    asked: [],
    away: false,
    check: async () => answering('check'),
    async find(sid) {
      answering(`find ${sid}`)
      return everybody.find((p) => p.externalId === idOfSid(sid)) ?? null
    },
    async named(name) {
      answering(`named ${name}`)
      const short = name.slice(name.indexOf('\\') + 1)
      return everybody.find((p) => (p.kind === 'group' ? p.name === short : p.address === name || p.address?.split('@')[0] === short)) ?? null
    },
    async members(group): Promise<GroupRead> {
      answering(`members ${group.name}`)
      const at = { name: group.name, readAt: new Date(0) }
      if (group.externalId === COMPANY.externalId) return { ...at, members: [...people] }
      if (!sidOfId(group.externalId)) return { ...at, members: [], problem: 'unread' }
      const found = [...groups].find(([g]) => g.externalId === group.externalId)
      return found ? { ...at, name: found[0].name, members: [...found[1]] } : { ...at, members: [], problem: 'unread' }
    },
    close: async () => undefined,
  }
  function answering(what: string) {
    from.asked.push(what)
    if (from.away) throw new ConnectorError('unavailable')
  }
  return from
}
