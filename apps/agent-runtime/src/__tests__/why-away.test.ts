import { expect, test } from 'bun:test'
import { whyAway } from '../engine-part.ts'

test.each([
  ['53100', 'its disk is full'],
  ['full', 'its disk is full'],
  ['53300', 'it has no free connection'],
  ['busy', 'it has no free connection, or not enough memory or another resource'],
  ['58030', 'its disk or its system gives errors'],
  ['40P01', 'other work in it was in the way'],
  ['53200', 'it has not enough memory or another resource'],
  ['28P01', 'it refuses the login'],
  ['login_refused', 'it refuses the login'],
  ['certificate_refused', 'this program does not trust its certificate'],
  ['SELF_SIGNED_CERT_IN_CHAIN', 'this program does not trust its certificate'],
  ['25006', 'it takes no changes'],
  ['57P01', 'it starts, stops or ended the connection'],
  ['EMFILE', 'this program may open no more files and connections'],
  ['ECONNREFUSED', 'it does not answer'],
  ['connection_lost', 'it does not answer'],
])('an operator reads in words why the engine waits for the database: %s', (code, why) => {
  expect(whyAway(code)).toBe(why)
})
