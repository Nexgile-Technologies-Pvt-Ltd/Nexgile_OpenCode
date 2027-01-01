/** The name of a file of test data, which somebody saves on their own computer (#2498). */
import { expect, test } from 'bun:test'
import { fileNameOf } from '../rows.ts'

test('says what is in it in any script, and real data says so', () => {
  expect(fileNameOf({ way: 'made_up' }, ['Policies, 3 cases', 'claims'], 'csv')).toBe('Policies-3-cases-claims.csv')
  // the vowels of Hindi and the accents of a name are marks beside their letters
  expect(fileNameOf({ way: 'real' }, ['हिन्दी नाम', 'Größe'.normalize('NFD')], 'sql')).toBe('REAL-DATA-हिन्दी-नाम-Größe.sql')
})
