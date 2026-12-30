/**
 * Who may do what with a knowledge base (docs/agents/knowledge-bases.md). The rights of a base and those of a document hold together: whoever may
 * not search in a base gets nothing of it, and whoever may does not get a document that names others as its readers. Pure.
 */
import type { BaseRow } from '../store/index.ts'

/** A person or an access key, with the roles that they have in the area now. */
export interface Asker {
  kind: 'person' | 'access_key'
  id: string
  roles: ReadonlySet<string>
}

const ADMINISTRATOR = 'administrator'
/** They see which bases there are, with their numbers. The texts are for those whom a base names. */
const SEE_ALL: readonly string[] = [ADMINISTRATOR, 'builder', 'auditor', 'operator']
const MAKE: readonly string[] = [ADMINISTRATOR, 'builder']

/** The name of a package that stands for all of the area. */
export const EVERY_AGENT = '*'

type Whose = Pick<BaseRow, 'owner' | 'editors' | 'searchers'>

/** What this one may do with a base. All of it is false: for them there is no such base. */
export interface BaseRights {
  see: boolean
  /** Find something in it, and read it. */
  search: boolean
  /** Bring documents and take them out, say who may read them, and go back to an older version. */
  change: boolean
  /** Its name, who may do what, and delete it. */
  set: boolean
  /** Say who owns it. */
  give: boolean
  /** Let a new version answer, or refuse it. */
  approve: boolean
}

export const NO_RIGHTS: BaseRights = { see: false, search: false, change: false, set: false, give: false, approve: false }

/** They see every base that there is. */
export const seesAll = (roles: ReadonlySet<string>): boolean => SEE_ALL.some((role) => roles.has(role))
export const mayMake = ({ roles }: Pick<Asker, 'roles'>): boolean => MAKE.some((role) => roles.has(role))

export function rightsOf({ owner, editors, searchers }: Whose, { kind, roles }: Pick<Asker, 'kind' | 'roles'>): BaseRights {
  const isOwner = roles.has(owner)
  const isAdministrator = roles.has(ADMINISTRATOR)
  const change = isOwner || isAdministrator || editors.some((role) => roles.has(role))
  const search = isOwner || [...editors, ...searchers].some((role) => roles.has(role))
  return {
    see: change || search || seesAll(roles), search, change, set: isOwner || isAdministrator, give: isAdministrator,
    // a program cannot stand up for what a text says
    approve: isOwner && kind === 'person',
  }
}

/** What somebody is, as `search_documents.readers` names it. */
export const readerOf = ({ kind, id, roles }: Asker): string[] => [...[...roles].map((role) => `role:${role}`), ...(kind === 'person' ? [`person:${id}`] : [])]
/** An agent or a workflow that works for nobody finds only what everybody in the base may read. */
export const NO_READER: readonly string[] = []

/** As a document names a reader of another system, from which it comes (KBS-8). */
export const THERE = 'there:'
/** Stands for nobody at all. */
export const NOBODY = `${THERE}nobody`
/** Its rights are those of another system: nobody changes them here, and whoever does not have them does not hear that it exists. */
export const isFromThere = (readers: readonly string[] | null): boolean => readers !== null && readers.some((one) => one.startsWith(THERE))

export const mayRead = (readers: readonly string[] | null, reader: readonly string[]): boolean => readers === null || readers.some((one) => reader.includes(one))

/** Whether workflows of this package bring documents. Only a package that is named: there is no word for all of them. */
export const mayWrite = ({ writers }: Pick<BaseRow, 'writers'>, packageName: string): boolean => writers.includes(packageName)
export const isOpenTo = ({ agents }: Pick<BaseRow, 'agents'>, packageName: string): boolean => agents.includes(EVERY_AGENT) || agents.includes(packageName)
