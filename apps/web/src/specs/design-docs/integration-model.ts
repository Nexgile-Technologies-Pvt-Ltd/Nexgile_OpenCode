/**
 * DSI-3: what the sheet of an outside system (a ```integration block) shows, the same on its card in the editor and on
 * its page: the rows it answers, in one order, and the questions nobody has answered yet, each with the key to write in
 * the block. Pure: the card draws them with the DOM and the pages with React.
 */
import type { DesignBlockDetails, DesignComponentEntry, IntegrationQuestion } from '@nexgile/platform-client'
import { designBlockNameKey } from '@nexgile/spec-model/design-blocks'
import { formatDate } from '../../format'

type Translate = (key: string, values?: Record<string, unknown>) => string

export type IntegrationDetails = Omit<Extract<DesignBlockDetails, { kind: 'integration' }>, 'kind'>

/** The short label of each question, on the card's rows and in the Design page's list. */
export const INTEGRATION_LABEL_KEYS: Record<IntegrationQuestion, string> = {
  purpose: 'specs.designDocs.integration.purpose',
  owner: 'specs.designDocs.integration.owner',
  contact: 'specs.designDocs.integration.contact',
  contract: 'specs.designDocs.integration.contract',
  sign_in: 'specs.designDocs.integration.signIn',
  test_system: 'specs.designDocs.integration.testSystem',
  test_data: 'specs.designDocs.integration.testData',
  limits: 'specs.designDocs.integration.limits',
  personal_data: 'specs.designDocs.integration.personalData',
  when_slow: 'specs.designDocs.integration.whenSlow',
  when_wrong: 'specs.designDocs.integration.whenWrong',
  when_down: 'specs.designDocs.integration.whenDown',
  costs: 'specs.designDocs.integration.costs',
  contract_end: 'specs.designDocs.integration.contractEnd',
}

/** The sentence that asks each question. */
export const INTEGRATION_QUESTION_KEYS: Record<IntegrationQuestion, string> = {
  purpose: 'specs.designDocs.integration.question.purpose',
  owner: 'specs.designDocs.integration.question.owner',
  contact: 'specs.designDocs.integration.question.contact',
  contract: 'specs.designDocs.integration.question.contract',
  sign_in: 'specs.designDocs.integration.question.signIn',
  test_system: 'specs.designDocs.integration.question.testSystem',
  test_data: 'specs.designDocs.integration.question.testData',
  limits: 'specs.designDocs.integration.question.limits',
  personal_data: 'specs.designDocs.integration.question.personalData',
  when_slow: 'specs.designDocs.integration.question.whenSlow',
  when_wrong: 'specs.designDocs.integration.question.whenWrong',
  when_down: 'specs.designDocs.integration.question.whenDown',
  costs: 'specs.designDocs.integration.question.costs',
  contract_end: 'specs.designDocs.integration.question.contractEnd',
}

/** One row of a sheet: a text or a list, and the address a text is when it is nothing but one. */
export interface IntegrationRow {
  key: IntegrationQuestion | 'found'
  labelKey: string
  value: string | string[]
  href: string | null
}

/** The address a value is, when it is one http(s) address and nothing else. */
export function addressOf(value: string): string | null {
  if (!/^https?:\/\/\S+$/i.test(value)) return null
  try {
    return new URL(value).href
  } catch {
    return null
  }
}

/** The rows of a sheet that hold something, in the order of the questions; what was found out comes last, newest first. */
export function integrationRows(details: IntegrationDetails, t: Translate): IntegrationRow[] {
  const values: Record<IntegrationQuestion, string | string[] | null> = {
    purpose: details.purpose,
    owner: details.owner,
    contact: details.contact,
    contract: details.contract,
    sign_in: details.signIn,
    test_system: details.testSystem,
    test_data: details.testData,
    limits: details.limits,
    personal_data: details.personalData,
    when_slow: details.whenSlow,
    when_wrong: details.whenWrong,
    when_down: details.whenDown,
    costs: details.costs,
    contract_end: details.contractEnd,
  }
  const rows: IntegrationRow[] = []
  for (const key of Object.keys(INTEGRATION_LABEL_KEYS) as IntegrationQuestion[]) {
    const value = values[key]
    if (!value?.length) continue
    rows.push({ key, labelKey: INTEGRATION_LABEL_KEYS[key], value, href: typeof value === 'string' ? addressOf(value) : null })
  }
  if (details.found.length > 0) {
    const value = details.found.map(f => t('specs.designDocs.integration.foundOn', { date: formatDate(`${f.date}T12:00:00.000Z`), note: f.note }))
    rows.push({ key: 'found', labelKey: 'specs.designDocs.integration.found', value, href: null })
  }
  return rows
}

/** The names each block of the registry is used by, by the block's key ("Used by" on the cards). */
export function usersByName(entries: readonly DesignComponentEntry[] | null): Map<string, readonly string[]> {
  return new Map((entries ?? []).filter(e => e.usedBy.length > 0).map(e => [designBlockNameKey(e.name), e.usedBy]))
}
