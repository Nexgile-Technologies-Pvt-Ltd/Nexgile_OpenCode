/** RPL-2: the numbers the REST contract and the reading of the documents both hold stay equal. */
import { expect, test } from 'bun:test'
import { MigrationDecimal, REHEARSAL_LIMITS, SPEC_STARTER_TEMPLATES, TEMPLATE_TYPES as CLIENT_TYPES } from '@nexgile/platform-client'
import { isMigrationDecimal, MAX_MIGRATION_CHECK_NAME_CHARS, MAX_MIGRATION_CHECKS, MAX_REHEARSAL_CSV_CHARS, MAX_REJECTED_COUNT } from '@nexgile/spec-model/data-migration'
import { SPEC_STARTERS } from '@nexgile/spec-model/starter-documents'
import { TEMPLATE_TYPES } from '@nexgile/spec-model/templates'

test('the limits, the starter templates and the template types of the client are those of spec-model', () => {
  expect([REHEARSAL_LIMITS.checks, REHEARSAL_LIMITS.nameChars, REHEARSAL_LIMITS.csvChars, REHEARSAL_LIMITS.records]).toEqual([MAX_MIGRATION_CHECKS, MAX_MIGRATION_CHECK_NAME_CHARS, MAX_REHEARSAL_CSV_CHARS, MAX_REJECTED_COUNT])
  expect([...SPEC_STARTER_TEMPLATES]).toEqual([...SPEC_STARTERS])
  expect([...CLIENT_TYPES]).toEqual([...TEMPLATE_TYPES])
})

test('both read the same text as a value', () => {
  for (const text of ['0', '-0', '1048576.10', '-3.5', '9'.repeat(30), '9'.repeat(31), '1.', '.5', '1,5', '1e3', '+1', ' 1', '1 ', '', '٣', '1.1234567890123', 'NaN', '1\n']) {
    expect([text, MigrationDecimal.safeParse(text).success]).toEqual([text, isMigrationDecimal(text)])
  }
})
