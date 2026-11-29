# Correctness properties: cart

## Requirement 1: Add items

### P1.1

- Criterion 1.1 (event-driven (WHEN)): WHEN x THE cart SHALL y
- Property: For every x, y.
- Test: `src/cart.property.test.ts` › "P1.1: adding contains"
- Status: **passed** (100 runs)

### P1.2

- Property: For every quantity <= 0, rejected.
- Test: src/cart.property.test.ts › "P1.2"
- Status: failed — counterexample: quantity = 0

### P1.3

- Property: Never more than 99.
- Test: _not written yet_
- Status: not testable: needs the checkout service
