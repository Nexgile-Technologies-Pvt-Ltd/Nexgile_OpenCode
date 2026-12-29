import { describe, expect, test } from 'bun:test'
import { spreadsheetOf, spreadsheetQuery, spreadsheetSeparator } from '../spreadsheet'

describe('how a table is saved for the spreadsheet of this person', () => {
  test('semicolons where a number is written 1,5 and in Switzerland; commas elsewhere', () => {
    for (const language of ['de-DE', 'de', 'de-AT', 'fr-FR', 'fr-CA', 'es-ES', 'pt-BR', 'nl-NL', 'it-IT', 'ru-RU', 'tr-TR', 'pl', 'sv-SE']) expect([language, spreadsheetSeparator(language)]).toEqual([language, 'semicolon'])
    for (const language of ['de-CH', 'it-CH', 'de-LI']) expect([language, spreadsheetSeparator(language)]).toEqual([language, 'semicolon_point'])
    for (const language of ['en-US', 'en-GB', 'en', 'es-MX', 'zh-CN', 'ja-JP', 'he-IL', 'hi-IN', 'ko']) expect([language, spreadsheetSeparator(language)]).toEqual([language, 'comma'])
  })

  test('a language that the browser does not know, or none: commas', () => {
    for (const language of ['', 'not a language', '-', 'xx_YY']) expect([language, spreadsheetSeparator(language)]).toEqual([language, 'comma'])
  })

  test('the address of a table says it only where the usual comma is wrong', () => {
    expect([spreadsheetQuery('en-GB'), spreadsheetQuery('fr-FR'), spreadsheetQuery('de-CH')]).toEqual([{}, { separator: 'semicolon' }, { separator: 'semicolon_point' }])
  })

  test('a table that the app brings along: its columns and its numbers as this person writes them', () => {
    const table = 'when,value,of\r\n2027-03-01,4.5,visits\r\n2027-03-02,12,v1.2\r\n'
    expect(spreadsheetOf(table, 'en-GB')).toBe(table)
    expect(spreadsheetOf(table, 'de-DE')).toBe('\uFEFFwhen;value;of\r\n2027-03-01;"4,5";visits\r\n2027-03-02;12;v1.2\r\n')
    expect(spreadsheetOf('a,b\n1.5,x\n', 'de-CH')).toBe('\uFEFFa;b\r\n1.5;x\r\n')
  })
})
