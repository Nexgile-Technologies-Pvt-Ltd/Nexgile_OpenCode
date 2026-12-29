import type { Fits } from '../schema/fits.ts'

/** The namespace of what Studio adds to a DMN file about a column: its name in the files and its whole type. */
export const OWN = 'urn:nexgile:agents:dmn:v1'
/** The language of a cell that FEEL has no words for. Another program does not know it and refuses the file, so it never decides wrongly. */
export const OWN_CELLS = 'urn:nexgile:agents:cells:v1'

/** What DMN calls each way to read a table: the hit policy, and the operator of COLLECT. */
export const POLICIES: Readonly<Record<Fits, readonly [policy: string, aggregation?: string]>> = {
  one: ['UNIQUE'], any: ['ANY'], first: ['FIRST'], priority: ['PRIORITY'],
  list: ['COLLECT'], list_by_row: ['RULE ORDER'], list_by_priority: ['OUTPUT ORDER'],
  sum: ['COLLECT', 'SUM'], count: ['COLLECT', 'COUNT'], smallest: ['COLLECT', 'MIN'], largest: ['COLLECT', 'MAX'],
}
