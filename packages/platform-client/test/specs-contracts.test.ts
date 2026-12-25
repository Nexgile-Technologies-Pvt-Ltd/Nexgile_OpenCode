import { describe, expect, test } from 'bun:test'
import { ContractName } from '../src/schemas/specs-contracts.ts'

describe('the file name of an API contract', () => {
  test('is a file name of one folder that every system can check out', () => {
    for (const name of ['orders.openapi.yaml', 'a.yml', 'contracts.json', 'com10.yaml']) expect(ContractName.safeParse(name).success).toBe(true)
    for (const name of ['', 'a.txt', 'a/b.yaml', 'a..yaml', 'con.yaml', 'CON.yaml', 'aux.openapi.yaml', 'Lpt1.json']) expect(ContractName.safeParse(name).success).toBe(false)
  })
})
