/** What stands in the database of a record that a document names: nobody reads it without the keys of the Runtime, and one area has nothing of another one. */
import { describe, expect, test } from 'bun:test'
import { createSealer } from '../../content-checks/index.ts'
import { CannotDecrypt, type RuntimeKeys } from '../../record/index.ts'
import { RecordSeals } from '../seals.ts'

const keys = (...list: Array<[name: string, byte: number]>): RuntimeKeys => ({ current: list[0]![0], keys: new Map(list.map(([name, byte]) => [name, new Uint8Array(32).fill(byte)])) })
const seals = new RecordSeals(createSealer(keys(['a', 1])))
const SAID = { keys: ['4711'], said: 'customer no. C-004711' }
const sealed = (of = seals, area = 'finance', kind = 'kind-1') => { const { bytes, keyId } = of.seal(area, kind, SAID); return { ciphertext: bytes, keyId } }

describe('the keys beside a document', () => {
  test('are read with the keys of the Runtime alone, in their own area and their own list', () => {
    expect(seals.open('finance', 'kind-1', sealed())).toEqual(SAID)
    const text = Buffer.from(sealed().ciphertext).toString('latin1')
    for (const word of ['4711', 'customer']) expect(text).not.toContain(word)
    expect(() => seals.open('legal', 'kind-1', sealed())).toThrow(CannotDecrypt)
    expect(() => seals.open('finance', 'kind-2', sealed())).toThrow(CannotDecrypt)
    expect(() => new RecordSeals(createSealer(keys(['a', 2]))).open('finance', 'kind-1', sealed())).toThrow(CannotDecrypt)
  })

  test('the same customer has another mark in another area and in another list, so two organisations have nothing in common', () => {
    const marks = [seals.markOf('finance', 'crm', '4711'), seals.markOf('legal', 'crm', '4711'), seals.markOf('finance', 'erp', '4711'), seals.markOf('finance', 'crm', '4712')]
    expect(new Set(marks).size).toBe(4)
    expect(seals.markOf('finance', 'crm', '4711')).toBe(marks[0]!)
    // whoever has a copy of the database cannot try out all numbers without the keys
    expect(new RecordSeals(createSealer(keys(['a', 2]))).markOf('finance', 'crm', '4711')).not.toBe(marks[0]!)
  })

  test('while the keys change, a record is found by the mark of each of them', () => {
    const changed = new RecordSeals(createSealer(keys(['b', 2], ['a', 1])))
    expect(changed.marksOf('finance', 'crm', '4711')).toContain(seals.markOf('finance', 'crm', '4711'))
    expect(changed.open('finance', 'kind-1', sealed())).toEqual(SAID)
  })

  test('the same words are found again however they are written, and a list knows whether it is the same', () => {
    expect(seals.saidMarkOf('finance', 'kind-1', ' Nordwerk\n HANDELS  GmbH ')).toBe(seals.saidMarkOf('finance', 'kind-1', 'Nordwerk Handels GmbH'))
    expect(seals.saidMarkOf('finance', 'kind-1', 'Nordwerk Handel GmbH')).not.toBe(seals.saidMarkOf('finance', 'kind-1', 'Nordwerk Handels GmbH'))
    expect(seals.listMarkOf('finance', 'kind-1', ['ab', 'c'])).not.toBe(seals.listMarkOf('finance', 'kind-1', ['a', 'bc']))
  })
})
