/**
 * How a thing on SAP or Salesforce was made (IMP-9), and how much an upgrade puts it at risk unless a team says otherwise.
 *
 * The three classes are those of the exports (`ObjectOrigin`, DBR-9): `standard` came with the platform or with an installed
 * package, `configured` was set up on screens, `custom` is a program or an automation of the team. The risks follow what the
 * vendors say of each way; the sources are in docs/specs/platform-upgrades.md. A project can change each of them.
 *
 * Browser-safe and free of Node imports.
 */
import type { ObjectOrigin } from '../codebase-index/readers/rules-text.ts'

export type InventoryPlatform = 'salesforce' | 'sap'
export type { ObjectOrigin }
export type UpgradeRisk = 'low' | 'medium' | 'high'

interface Way {
  class: ObjectOrigin
  risk: UpgradeRisk
}

export const SALESFORCE_WAYS = {
  /** An object, a field or a list of values of Salesforce itself. */
  standard: { class: 'standard', risk: 'low' },
  /** What an installed package brought (`vendor__Name__c`). */
  package: { class: 'standard', risk: 'medium' },
  /** Fields, rules, pages of a record, rights: what is set up without a program. */
  settings: { class: 'configured', risk: 'low' },
  flow: { class: 'custom', risk: 'medium' },
  /** Workflow rules and processes of Process Builder: without support since the end of 2025. */
  old_automation: { class: 'custom', risk: 'high' },
  apex: { class: 'custom', risk: 'medium' },
  trigger: { class: 'custom', risk: 'medium' },
  /** Visualforce, Aura and Lightning pages, and the files they load. */
  page: { class: 'custom', risk: 'medium' },
} as const satisfies Record<string, Way>

export const SAP_WAYS = {
  /** An object of SAP that is in the repository, without a sign of what the team did to it. */
  standard: { class: 'standard', risk: 'medium' },
  /** Tables, values, texts and settings. */
  settings: { class: 'configured', risk: 'low' },
  /** Through a place SAP made for it: a BAdI, an append structure, an extended view. */
  extension: { class: 'custom', risk: 'low' },
  /** The older places: customer exits, user exits, classic BAdIs. */
  exit: { class: 'custom', risk: 'medium' },
  program: { class: 'custom', risk: 'medium' },
  /** Code that is put into SAP's own source without changing it. */
  enhancement: { class: 'custom', risk: 'high' },
  /** SAP's own source, changed. */
  modification: { class: 'custom', risk: 'high' },
  /** A copy of a program of SAP under a name of the team's. */
  copy: { class: 'custom', risk: 'high' },
} as const satisfies Record<string, Way>

export type SalesforceWay = keyof typeof SALESFORCE_WAYS
export type SapWay = keyof typeof SAP_WAYS
export type InventoryWay = SalesforceWay | SapWay

const WAYS: Record<InventoryPlatform, Readonly<Record<string, Way>>> = { salesforce: SALESFORCE_WAYS, sap: SAP_WAYS }

/** The ways of a platform, in the order of the lists above. */
export const waysOf = (platform: InventoryPlatform): InventoryWay[] => Object.keys(WAYS[platform]) as InventoryWay[]
export const wayOf = (platform: InventoryPlatform, way: string): Way | undefined => (Object.hasOwn(WAYS[platform], way) ? WAYS[platform][way] : undefined)
