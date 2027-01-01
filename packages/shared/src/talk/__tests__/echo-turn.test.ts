import { describe, expect, it } from 'bun:test'
import { isEcho } from '../echo'
import { endingOf, isTurnOver } from '../turn'

describe('the voice of the answer, back in the microphone', () => {
  const VOICE = 'The export is nearly done. It asks whether it should also change the old invoices. I tell it: only new ones. Shall I?'
  it('is known by its words, also with a few wrong ones and from the middle', () => {
    for (const heard of ['whether it should also change the old invoices', 'Weather it should also change the old in voices.', 'only new ones. Shall I?', 'the export is nearly done', 'invoices', '', '…']) expect([heard, isEcho(heard, VOICE)]).toEqual([heard, true])
  })
  it('is not what somebody says', () => {
    for (const heard of ['Yes.', 'Yes, please.', 'Stop, how much did it cost?', 'Nein', 'tell it to use the blue one instead', 'No, all of them']) expect([heard, isEcho(heard, VOICE)]).toEqual([heard, false])
    expect(isEcho('Yes', '')).toBe(false)
  })
  it('is found in languages without spaces too', () => {
    expect(isEcho('請求書も変更しますか', '古い請求書も変更しますか。')).toBe(true)
    expect(isEcho('はい、お願いします', '古い請求書も変更しますか。')).toBe(false)
  })
  it('a word of the voice alone counts as the voice: a yes that it said itself is none', () => {
    expect(isEcho('Yes', 'It says yes to the plan.')).toBe(true)
  })
})

describe('when a turn is over', () => {
  it('sooner after a whole sentence, later after a word that nobody ends with', () => {
    for (const text of ['How far is the export?', 'Only new ones.', 'Ja.', '終わりましたか？']) expect([text, endingOf(text)]).toEqual([text, 'whole'])
    for (const text of ['How far is the export', 'only new ones', '新しいものだけ']) expect([text, endingOf(text)]).toEqual([text, 'open'])
    for (const text of ['Tell it to', 'How far is the export and', 'Ich möchte, dass', 'only new ones,', 'Well…', 'Um', 'それで', 'And the', 'Tell it to use the.', '그리고']) expect([text, endingOf(text)]).toEqual([text, 'hanging'])
  })
  it('never before its words are known, and always after a long quiet', () => {
    expect(isTurnOver(null, 60)).toBe(false)
    expect(isTurnOver('How far is it?', 0.4)).toBe(false)
    expect(isTurnOver('How far is it?', 0.5)).toBe(true)
    expect(isTurnOver('How far is it', 0.9)).toBe(false)
    expect(isTurnOver('How far is it', 1.1)).toBe(true)
    expect(isTurnOver('How far is it and', 2)).toBe(false)
    expect(isTurnOver('How far is it and', 2.5)).toBe(true)
  })
})
