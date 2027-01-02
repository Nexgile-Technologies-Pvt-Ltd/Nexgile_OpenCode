import { describe, expect, test } from 'bun:test'
import { hasCopy, isInCopy, noteInCopy } from '../in-copy.ts'

const [US, TOM, ANNA] = ['service@acme.test', 'tom@acme.test', 'anna@customer.test']
const mail = (to: string[], cc: string[], from = ANNA) => ({ from, to, cc })

describe('whether a mailbox stands only in the copy', () => {
  test('it does when the mail is written to somebody else, however the address is written', () => {
    expect(isInCopy(mail([TOM], [US]), [US])).toBe(true)
    expect(isInCopy(mail([TOM], ['bea@customer.test', ' Service+Orders@ACME.test ']), [US])).toBe(true)
    // another name of the same mailbox
    expect(isInCopy(mail([TOM], ['help@acme.test']), [US, 'help@acme.test'])).toBe(true)
  })

  test('it does not when it is written to us too, when we have written it, and when it names us nowhere', () => {
    expect(isInCopy(mail([US], []), [US])).toBe(false)
    expect(isInCopy(mail([TOM, US], [ANNA]), [US])).toBe(false)
    expect(isInCopy(mail(['service+orders@acme.test'], [US]), [US])).toBe(false)
    expect(isInCopy(mail([TOM], [US], US), [US])).toBe(false)
    // over a list, by a rule, or as a blind copy
    expect(isInCopy(mail([TOM], ['bea@customer.test']), [US])).toBe(false)
  })

  test('whoever writes to themselves, or to nobody, has written to those in the copy', () => {
    expect(isInCopy(mail([ANNA], [US]), [US])).toBe(false)
    expect(isInCopy(mail([], [US]), [US])).toBe(false)
  })

  test('nothing is said where nobody knows the addresses of the mailbox, and nobody has to know them without a copy', () => {
    expect([isInCopy(mail([TOM], [US]), null), isInCopy(mail([TOM], [US]), [])]).toEqual([null, null])
    expect([isInCopy(mail([TOM], []), null), hasCopy(mail([TOM], [])), hasCopy(mail([TOM], [US]))]).toEqual([false, false, true])
  })

  test('an agent hears it in words that name nobody, and only of such a mail', () => {
    const notes: string[] = []
    const note = (text: string) => void notes.push(text)
    for (const inCopy of [true, false, null, undefined]) noteInCopy({ note }, { ...(inCopy !== undefined && { inCopy }) })
    expect(notes).toEqual(['This mailbox stands only in the copy of this mail: it is written to somebody else, and what it asks for is theirs to do. Do only what it asks of this mailbox itself.'])
  })
})
