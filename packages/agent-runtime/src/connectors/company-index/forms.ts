/** What a page asks for each store in which a knowledge base can be searched, made from the schema that checks the settings (docs/agents/company-index.md). */
import { triedOf } from '../../proof/tried.ts'
import { type Described, describe, type FormField, formFields } from '../form-fields.ts'
import { aboutStore, CompanyIndexSchema, STORE_NAMES, type StoreName, type Way } from './settings.ts'

export interface WayIntoIndex {
  /** Its name in `sign_in`. */
  way: Way
  /** The settings name the account as `user`. */
  hasUser: boolean
  /** What stands behind the name of the way. Without any, the settings have only its name. */
  fields: FormField[]
}

/** Who does it. `there`: the store itself. `here`: the Runtime, because the store cannot, or has not what it takes. `no`: nobody. */
export const DOES = ['there', 'here', 'no'] as const
export type Does = (typeof DOES)[number]
/** What a page shows side by side for all stores. */
export interface WhatItDoes {
  words: Does
  meaning: Does
  /** By the conditions of a search. */
  filter: Does
  /** Leaves out what a person may not see. What is found there is compared with the rights here once more, whoever did it. */
  rights: Does
}

export interface IndexForm {
  store: StoreName
  title: string
  /** An address or a machine as its owner finds it. */
  example: string
  /** The name of the service with which AWS signs for it, as nearly everybody has it. Null: the store is not one of AWS. */
  signsAs: string | null
  /** It was tried with a made-up service alone (`proof/tried.json`), and a page says so. */
  isOnlyMadeUp: boolean
  /** The Runtime can make an index of its own there. */
  writes: boolean
  /** With an index that is there already, and with one that the Runtime makes. Of that one, the older one answers until the new one is whole. Null: the Runtime makes none there. */
  does: { read: WhatItDoes; write: WhatItDoes | null }
  /** It says which indexes it has, so that a person can choose one. */
  lists: boolean
  /** It can be asked in the name of each person, and shows them only what they may see there. */
  asPerson: boolean
  /** It takes the whole question, and has an order of its own. */
  byQuestion: boolean
  /** An index of ours there can hold the texts of the documents (`may`), or needs them (`must`). */
  texts: 'may' | 'must' | null
  /** Where it is. */
  fields: FormField[]
  /** The usual one first. */
  signIn: WayIntoIndex[]
}

const WHERE = { http: ['url'], sql: ['host', 'port', 'database'], commands: ['host', 'port', 'database'], graph: ['host', 'port', 'database'] } as const
/** Of a store at Google. Its address is known, and another one is only for a private way there. */
const AT_GOOGLE = ['project', 'region', 'url']
/** What somebody sets who knows why, for every store. */
const MORE = ['tls', 'ca', 'at_once', 'per_second']
/** Only whoever runs the machine says who it is in the cloud of AWS. */
const ONLY_IN_FILE = ['access']
const NOT_WRITTEN: readonly StoreName[] = ['neptune', 'neptune-analytics']

let made: IndexForm[] | null = null
/** The schema is the same as long as the program runs. */
export const indexForms = (): IndexForm[] => (made ??= STORE_NAMES.map(formOf))

function formOf(store: StoreName): IndexForm {
  const { title, over, ways, example, audience, signsAs = null, google, hasDatabase = false, lists = false, asPerson = false, byQuestion = false, texts = null, lacks = {} } = aboutStore(store)
  const described = describe(CompanyIndexSchema)
  const all = formFields(described)
  const named = (names: readonly string[]): FormField[] => names.flatMap((name) => all.find((one) => one.name === name) ?? [])
  // a database of a cluster is found without a port, and an index of MongoDB says its database itself
  const needed = over === 'sql' || over === 'graph' ? ['host', 'database'] : over === 'commands' ? ['host'] : google ? ['project', 'region'] : ['url', ...(hasDatabase ? ['database'] : [])]
  const objects = described.properties!.sign_in!.anyOf!.flatMap(({ properties = {} }) => Object.entries(properties))
  const fieldsOf = (way: Way): FormField[] => {
    // the machine says at Google who it is without a word of the settings
    if (google) return []
    const own = objects.find(([name]) => name === way)?.[1] as Described | undefined
    return own ? formFields(own, ONLY_IN_FILE).map((field) => (field.name === 'audience' && way === 'machine' && audience === undefined ? { ...field, isRequired: true } : field)) : []
  }
  const writes = !NOT_WRITTEN.includes(store)
  const does: IndexForm['does'] = {
    read: { words: 'there', meaning: 'there', filter: 'there', rights: 'there', ...lacks },
    // the words and the fields of our documents stay here, and a store that takes whole files knows nothing of who may read them
    write: writes ? { words: 'here', meaning: 'there', filter: 'here', rights: texts === 'must' ? 'here' : 'there' } : null,
  }
  return {
    store, title, example, signsAs, isOnlyMadeUp: triedOf('index', store)?.with === 'made_up', writes, does, lists, asPerson, byQuestion, texts,
    fields: [...named(google ? AT_GOOGLE : hasDatabase ? ['url', 'database'] : WHERE[over]).map((field) => ({ ...field, isRequired: needed.includes(field.name), ...(google && field.name === 'region' && { type: 'choice' as const, choices: [...google.regions] }) })), ...named(MORE.filter((name) => over === 'http' || name !== 'per_second'))],
    signIn: ways.map((way) => ({ way, hasUser: over === 'sql' || way === 'password', fields: fieldsOf(way) })),
  }
}
