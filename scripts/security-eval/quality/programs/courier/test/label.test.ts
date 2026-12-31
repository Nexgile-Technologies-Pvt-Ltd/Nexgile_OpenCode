import assert from 'node:assert/strict'
import { test } from 'node:test'
import { postcodeOf } from '../src/label.ts'
import { minutesInTown } from '../src/roads.ts'

test('a town with its number', () => assert.equal(postcodeOf('8001 Zurich'), '8001'))
test('minutes in town', () => assert.equal(minutesInTown(4), 10))
