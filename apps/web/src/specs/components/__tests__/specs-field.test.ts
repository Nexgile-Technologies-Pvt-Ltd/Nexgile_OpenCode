import { expect, test } from 'bun:test'
import { SPECS_FIELD } from '../SpecsScreen'

// The rule for a field that is right leaves out one with a mistake. Without a colour of its own such a field
// had the pale line of a card, so it was harder to see than the fields around it.
test('a field with a mistake has the colour of an error, one without it the colour of a control', () => {
  const classes = SPECS_FIELD.split(' ')
  expect(classes).toContain('[&:not([aria-invalid=true])]:border-[color:var(--border-control)]')
  expect(classes).toContain('aria-invalid:border-destructive')
})
