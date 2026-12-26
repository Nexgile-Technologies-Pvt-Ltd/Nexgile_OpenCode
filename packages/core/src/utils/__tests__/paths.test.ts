import { describe, expect, it } from 'bun:test'
import { isStoredAttachment, personFileName } from '../paths.ts'

const ID = '68a5eb8f-8cfb-40ff-8f53-5b776252f9af'

describe('the name of a file as the person knows it', () => {
  it('leaves out the id a file sent with a message is stored under', () => {
    expect(personFileName(`/data/sessions/a/attachments/${ID}_Stock.xlsx`)).toBe('Stock.xlsx')
    expect(personFileName(`C:\\Users\\a\\attachments\\${ID}_Star night_2.pptx`)).toBe('Star night_2.pptx')
    expect(isStoredAttachment(`/data/sessions/a/attachments/${ID}_Stock.xlsx`)).toBe(true)
  })

  it('keeps the name of every other file', () => {
    expect(personFileName('/work/src/main.go')).toBe('main.go')
    expect(personFileName('main.go')).toBe('main.go')
    expect(personFileName(`/work/export/${ID}_Stock.xlsx`)).toBe(`${ID}_Stock.xlsx`)
    expect(personFileName('/work/attachments/2026_report.xlsx')).toBe('2026_report.xlsx')
    expect(isStoredAttachment(`/work/attachments/${ID}_sub/file.txt`)).toBe(false)
  })
})
