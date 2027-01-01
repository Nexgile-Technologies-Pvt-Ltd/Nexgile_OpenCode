import { describe, expect, test } from 'bun:test'
import { isByProgram } from '../automatic.ts'

const head = (lines: Record<string, string | null>) => isByProgram((name) => Object.entries(lines).find(([one]) => one.toLowerCase() === name.toLowerCase())?.[1])

describe('a program has written', () => {
  test.each([
    [{ 'Auto-Submitted': 'auto-replied' }],
    [{ 'auto-submitted': 'AUTO-GENERATED; type=notification' }],
    [{ 'Auto-Submitted': ' auto-notified; owner-email="a@acme.test"' }],
    // a word that the standard does not know yet counts too
    [{ 'Auto-Submitted': 'something-new' }],
    [{ 'X-Autoreply': 'yes' }],
    [{ 'X-Autorespond': 'away' }],
    [{ Precedence: 'bulk' }],
    [{ Precedence: 'Junk' }],
    [{ Precedence: 'auto_reply' }],
    [{ 'X-Auto-Response-Suppress': 'All' }],
    [{ 'X-Auto-Response-Suppress': 'DR, RN, NRN, OOF, AutoReply' }],
    [{ 'Return-Path': '<>' }],
    [{ 'Content-Type': 'multipart/report; report-type=delivery-status; boundary="x"' }],
  ])('%p', (lines) => expect(head(lines as Record<string, string>)).toBeTrue())
})

describe('a person has written', () => {
  test.each([
    [{}],
    [{ 'Auto-Submitted': 'no' }],
    [{ 'Auto-Submitted': 'No (a person)' }],
    [{ 'Auto-Submitted': '' }],
    // through a group or a list: each mail of a customer to a shared address has these
    [{ Precedence: 'list', 'List-Id': '<support.acme.test>', 'List-Unsubscribe': '<mailto:x@acme.test>' }],
    // only no receipts
    [{ 'X-Auto-Response-Suppress': 'DR, RN, NRN' }],
    [{ 'X-Auto-Response-Suppress': 'None' }],
    [{ 'Return-Path': '<otto@northwind.test>' }],
    [{ 'Content-Type': 'multipart/mixed; boundary="multipart/report"' }],
    [{ 'X-Autoreply': null }],
    [{ 'X-Autoreply': '' }],
  ])('%p', (lines) => expect(head(lines as Record<string, string | null>)).toBeFalse())
})
