/** Transcripts of meetings, `.vtt` and `.srt` (DRD-14). */
import { describe, expect, test } from 'bun:test'
import { convertTranscript } from '../transcript.ts'
import { BLOCK_CHARS, clock, clockOf, headingWithoutName, saidIn, shownLines, speakerName, speakersIn, transcriptMarkdown, withSpeakerNames, type SpokenLine } from '../transcript-text.ts'

const vtt = (...lines: string[]) => convertTranscript(['WEBVTT', '', ...lines, ''].join('\n'), 'text/vtt')
const srt = (...lines: string[]) => convertTranscript([...lines, ''].join('\n'), 'application/x-subrip')
/** The blocks of a transcript: a heading without its marks, and the text under it. */
const blocks = (markdown: string) => markdown.split(/^## /m).slice(1).map((block) => ({ heading: block.slice(0, block.indexOf('\n')), text: block.slice(block.indexOf('\n')).trim() }))
const headings = (markdown: string) => markdown.split('\n').filter((l) => l.startsWith('## '))
const line = (start: number, speaker: string | null, text: string): SpokenLine => ({ start, end: start + 1, speaker, text })

describe('a transcript of Teams', () => {
  const teams = vtt(
    '1f3c2a77-0d1a-4f7e-9a51-2f6d2a1f4b10/8-0',
    '00:12:30.120 --> 00:12:33.480',
    '<v Anna Schmidt>How long may a customer keep a parcel</v>',
    '',
    '1f3c2a77-0d1a-4f7e-9a51-2f6d2a1f4b10/8-1',
    '00:12:33.480 --> 00:12:35.000',
    '<v Anna Schmidt>before it has to come back?</v>',
    '',
    '1f3c2a77-0d1a-4f7e-9a51-2f6d2a1f4b10/11-0',
    '00:12:36.000 --> 00:12:39.200 align:start position:0%',
    '<v Ben O&#39;Neil>14 days, &amp; 30 for',
    'members.</v>',
  )

  test('the lines of one speaker are one, under the time and the names', () => {
    expect(teams).toBe("## 00:12:30 Anna Schmidt, Ben O'Neil\n\n**Anna Schmidt** (00:12:30): How long may a customer keep a parcel before it has to come back?\n\n**Ben O'Neil** (00:12:36): 14 days, & 30 for members.\n")
  })

  test('two voices in one line, and words nobody is named for', () => {
    expect(vtt('00:01.000 --> 00:04.000', '<v Anna>Yes.</v> <v.loud Ben>No.</v> Laughter', '', '00:05.000 --> 00:06.000', 'And now?')).toBe(
      '## 00:00:01 Anna, Ben\n\n**Anna** (00:00:01): Yes.\n\n**Ben** (00:00:01): No.\n\n**Unknown speaker** (00:00:01): Laughter And now?\n',
    )
    expect(vtt('00:01.000 --> 00:04.000', '<v>Who is this?</v>')).toBe('## 00:00:01\n\nWho is this?\n')
  })

  test('notes, styles, chapters without words and the tags of WebVTT are no text', () => {
    expect(
      vtt('NOTE', 'made by a program', '', 'STYLE', '::cue { color: red }', '', 'REGION', 'id:fred', '', 'intro', '00:00:01.000 --> 00:00:02.000', '<c.yellow>Good</c> <i>morning</i><00:00:01.500> <b>all</b>, 3 &lt; 5&nbsp;&gt; 2', '', '00:00:03.000 --> 00:00:04.000', '', 'NOTE the end'),
    ).toBe('## 00:00:01\n\nGood morning all, 3 < 5 > 2\n')
  })
})

describe('other programs', () => {
  test('Zoom writes the name before a colon, also in other scripts', () => {
    expect(vtt('1', '00:00:01.000 --> 00:00:03.000', 'Anna Schmidt: Good morning: shall we?', '', '2', '00:00:03.500 --> 00:00:05.000', 'yes, we shall', '', '3', '00:00:06.000 --> 00:00:07.000', '田中 さくら：はい。')).toBe(
      '## 00:00:01 Anna Schmidt, 田中 さくら\n\n**Anna Schmidt** (00:00:01): Good morning: shall we? yes, we shall\n\n**田中 さくら** (00:00:06): はい。\n',
    )
  })

  test('Webex names the speaker beside the number of the line', () => {
    expect(vtt('1 "Anna Schmidt" (3482190)', '00:00:01.000 --> 00:00:03.000', 'Good morning.', '', '2 "Ben" (77)', '00:00:03.000 --> 00:00:04.000', 'Morning.')).toBe('## 00:00:01 Anna Schmidt, Ben\n\n**Anna Schmidt** (00:00:01): Good morning.\n\n**Ben** (00:00:03): Morning.\n')
  })

  test('a word and a colon now and then are no names', () => {
    const lines = Array.from({ length: 10 }, (_, i) => [String(i + 1), `00:00:0${i},000 --> 00:00:0${i},900`, i === 3 ? 'Note: the fee is 5 euros.' : `Sentence ${i}.`, '']).flat()
    const markdown = srt(...lines)
    expect(headings(markdown)).toEqual(['## 00:00:00'])
    expect(markdown).toContain('Sentence 2. Note: the fee is 5 euros. Sentence 4.')
  })

  test('.srt with its numbers, tags, positions and empty lines between all lines', () => {
    const text = ['1', '00:00:01,000 --> 00:00:02,500', '{\\an8}<font color="#ffffff">ANNA: We begin</font>', '', '2', '00:00:02,600 --> 00:00:04,000', '- BEN: In 2026', '3', '00:00:05,000 --> 00:00:06,000', 'ANNA: a < b, and b > c']
    const expected = '## 00:00:01 ANNA, BEN\n\n**ANNA** (00:00:01): We begin\n\n**BEN** (00:00:02): In 2026\n\n**ANNA** (00:00:05): a < b, and b > c\n'
    expect(srt(...text)).toBe(expected)
    expect(srt(...text.flatMap((l) => [l, '']))).toBe(expected)
    expect(srt(...text).replaceAll('\n', '\r\n')).toBe(expected.replaceAll('\n', '\r\n'))
    expect(convertTranscript(text.join('\r\n'), 'application/x-subrip')).toBe(expected)
  })
})

describe('times', () => {
  test('lines that overlap stand in the order they begin, and one that ends before it begins counts', () => {
    expect(vtt('00:00:10.000 --> 00:00:20.000', '<v Anna>First.</v>', '', '00:00:22.000 --> 00:00:21.000', '<v Anna>Third.</v>', '', '00:00:12.000 --> 00:00:13.000', '<v Ben>Second.</v>')).toBe(
      '## 00:00:10 Anna, Ben\n\n**Anna** (00:00:10): First.\n\n**Ben** (00:00:12): Second.\n\n**Anna** (00:00:22): Third.\n',
    )
  })

  test('hours over 10 and over 99, minutes without an hour, and no fractions', () => {
    expect(headings(vtt('59:59.999 --> 01:00:00.000', 'a', '', '10:05:00.000 --> 10:05:01.000', 'b', '', '100:00:07 --> 100:00:08', 'c'))).toEqual(['## 00:59:59', '## 10:05:00', '## 100:00:07'])
    expect([clock(0), clock(3599.9), clock(36_000), clock(360_007), clock(-1)]).toEqual(['00:00:00', '00:59:59', '10:00:00', '100:00:07', '00:00:00'])
  })

  test('what a rolling caption shows again is there once', () => {
    expect(vtt('00:00:00.000 --> 00:00:02.000', 'so the first', '', '00:00:02.000 --> 00:00:02.010', 'so the first', '', '00:00:02.010 --> 00:00:04.000', 'so the first', 'question<00:00:02.500><c> is</c>', '', '00:00:04.000 --> 00:00:06.000', 'question is', 'the fee', '', '00:00:30.000 --> 00:00:31.000', 'the fee')).toBe(
      '## 00:00:00\n\nso the first question is the fee\n\n## 00:00:30\n\nthe fee\n',
    )
  })
})

describe('files that are not what they say', () => {
  test('files that a program changed on the way say the same: doubled or missing empty lines, an arrow of a program for letters, the end of a DOS file', () => {
    const id = (n: number) => `1f3c2a77-0d1a-4f7e-9a51-2f6d2a1f4b10/${n}-0`
    const teams = ['WEBVTT', '', id(8), '00:00:01.000 --> 00:00:03.000', '<v Anna>How long?</v>', '', id(9), '00:00:03.000 --> 00:00:04.000', '<v Ben>14 days.</v>', ''].join('\n')
    const zoom = ['WEBVTT', '', '1', '00:00:01.000 --> 00:00:03.000', 'Anna: How long?', '', '2', '00:00:03.000 --> 00:00:04.000', 'Ben: 14 days.', ''].join('\n')
    const said = '## 00:00:01 Anna, Ben\n\n**Anna** (00:00:01): How long?\n\n**Ben** (00:00:03): 14 days.\n'
    for (const text of [teams, zoom]) {
      const ways = [text, text.replaceAll('\n', '\r\r\n'), text.replaceAll('\n', '\n\n'), `\n\n${text.replaceAll('\n', '\n\n')}`, text.replace(/\n\n/g, '\n'), ...['–>', '—>', '→'].map((arrow) => text.replaceAll('-->', arrow)), `${text}\x1a`, `${text}\0\0`]
      expect(ways.map((way) => convertTranscript(way, 'text/vtt'))).toEqual(ways.map(() => said))
    }
    // a number that somebody says stays, where empty lines tell what belongs together
    expect(vtt('00:00:01.000 --> 00:00:02.000', 'How many?', '14', '', '00:00:03.000 --> 00:00:04.000', 'Good.')).toBe('## 00:00:01\n\nHow many? 14 Good.\n')
  })

  test('a file without a time stays the text it is; one without a word is empty', () => {
    expect(convertTranscript('WEBVTT - made by hand\n\nAnna: we agreed.\n', 'text/vtt')).toBe('Anna: we agreed.')
    expect(convertTranscript('just a text', 'application/x-subrip')).toBe('just a text')
    for (const empty of ['', 'WEBVTT', 'WEBVTT\n\n', 'WEBVTT\n\n00:01.000 --> 00:02.000\n\n']) expect(convertTranscript(empty, 'text/vtt')).toBe('')
  })

  test('100,000 lines take less than two seconds, and one long line does not hang', () => {
    const cues = Array.from({ length: 100_000 }, (_, i) => `${i + 1}\n${clock(i)},000 --> ${clock(i)},900\n${i % 3 === 0 ? 'Anna' : 'Ben'}: sentence ${i} of the meeting.\n`).join('\n')
    const started = performance.now()
    expect(headings(convertTranscript(cues, 'application/x-subrip')).length).toBeGreaterThan(800)
    convertTranscript(`1\n00:00:01,000 --> 00:00:02,000\n${'a b '.repeat(200_000)}`, 'application/x-subrip')
    convertTranscript(`1\n00:00:01,000 --> 00:00:02,000\n${'<v '.repeat(100_000)}`, 'text/vtt')
    // GitHub's computers with Windows and macOS are slow
    expect(performance.now() - started).toBeLessThan(process.platform === 'linux' ? 2_000 : 6_000)
  })
})

describe('the Markdown of a transcript', () => {
  test('a block ends after two minutes or 900 characters, and a long turn is cut with a time of its own', () => {
    const lines = Array.from({ length: 100 }, (_, i) => line(i * 5, i < 60 ? 'Anna' : i % 2 ? 'Ben' : 'Anna', `Sentence number ${i} says a little.`))
    const markdown = transcriptMarkdown(lines)
    const times = headings(markdown).map((h) => h.slice(3, 11))
    expect(times[0]).toBe('00:00:00')
    expect(times.length).toBeGreaterThan(4)
    for (const { text } of blocks(markdown)) expect(text.length).toBeLessThan(2 * BLOCK_CHARS)
    // every sentence is there once, in its order
    expect([...markdown.matchAll(/number (\d+) says/g)].map((m) => Number(m[1]))).toEqual(lines.map((_, i) => i))
    expect(headings(markdown).slice(0, 2)).toEqual(['## 00:00:00 Anna', '## 00:02:00 Anna'])
  })

  test('text and names that would be Markdown are not', () => {
    expect(transcriptMarkdown([line(0, null, '# no heading')])).toBe('## 00:00:00\n\n\\# no heading\n')
    expect(transcriptMarkdown([line(0, 'A', '- no list')])).toBe('## 00:00:00 A\n\n\\- no list\n')
    expect(transcriptMarkdown([line(0, 'A', '1. first')])).toBe('## 00:00:00 A\n\n1\\. first\n')
    expect(transcriptMarkdown([line(0, 'A', '```')])).toBe('## 00:00:00 A\n\n\\```\n')
    expect(transcriptMarkdown([line(0, 'A', '#1 is ours')])).toBe('## 00:00:00 A\n\n#1 is ours\n')
    expect([speakerName(' **Anna**\n # x '), speakerName('***'), speakerName('é'.repeat(100)).length]).toEqual(['Anna x', '', 80])
    expect(blocks(transcriptMarkdown([line(0, 'A', '# one'), line(1, 'B', '## two')]))).toHaveLength(1)
  })

  test('a heading names as many as it has room for', () => {
    const [heading] = headings(transcriptMarkdown(Array.from({ length: 8 }, (_, i) => line(i, `Person with a rather long name ${i}`, 'Hello.'))))
    expect(heading).toBe('## 00:00:00 Person with a rather long name 0, Person with a rather long name 1, Person with a rather long name 2, Person with a rather long name 3, …')
  })
})

describe('naming the speakers', () => {
  const markdown = transcriptMarkdown([line(0, 'Speaker 1', 'Good morning.'), line(5, 'Speaker 2', 'Speaker 1 is early.'), line(9, 'Speaker 1', 'As always: **bold** (00:00:09): x'), line(200, 'Speaker 2', 'A long time later.'), line(400, null, 'Nobody.')])

  test('who speaks, how often, from when, and a sentence to know them by', () => {
    expect(speakersIn(markdown)).toEqual([
      { label: 'Speaker 1', turns: 2, at: '00:00:00', example: 'As always: **bold** (00:00:09): x' },
      { label: 'Speaker 2', turns: 2, at: '00:00:05', example: 'Speaker 1 is early.' },
    ])
    expect(speakersIn('# A document\n\n## Rules\n\nText.')).toEqual([])
  })

  test('the names stand in headings and turns, and what was said stays', () => {
    const named = withSpeakerNames(markdown, new Map([['Speaker 1', 'Anna Schmidt'], ['Speaker 2', 'Ben']]))
    expect(named).toBe(
      '## 00:00:00 Anna Schmidt, Ben\n\n**Anna Schmidt** (00:00:00): Good morning.\n\n**Ben** (00:00:05): Speaker 1 is early.\n\n**Anna Schmidt** (00:00:09): As always: **bold** (00:00:09): x\n\n## 00:03:20 Ben\n\nA long time later.\n\n## 00:06:40\n\nNobody.\n',
    )
    // and back again
    expect(withSpeakerNames(named, new Map([['Anna Schmidt', 'Speaker 1'], ['Ben', 'Speaker 2']]))).toBe(markdown)
  })

  test('names can change places, and two voices can be one person', () => {
    expect(speakersIn(withSpeakerNames(markdown, new Map([['Speaker 1', 'Speaker 2'], ['Speaker 2', 'Speaker 1']]))).map((s) => [s.label, s.at])).toEqual([['Speaker 2', '00:00:00'], ['Speaker 1', '00:00:05']])
    const one = withSpeakerNames(markdown, new Map([['Speaker 2', 'Speaker 1']]))
    expect(speakersIn(one)).toEqual([expect.objectContaining({ label: 'Speaker 1', turns: 4 })])
    expect(headings(one)[0]).toBe('## 00:00:00 Speaker 1')
  })
})

describe('who said a sentence, and when', () => {
  const [talk, alone, nobody] = blocks(transcriptMarkdown([line(750, 'Anna Schmidt', 'How long may it stay?'), line(756, 'Ben', '14 days, & **30** for members.'), line(758, 'Ben', 'No longer.'), line(760, null, 'Hm.'), line(1000, 'Schmidt, Anna', 'A long time later.'), line(3661, null, 'Nobody.')]))

  test('the turn the words stand in', () => {
    expect(talk!.heading).toBe('00:12:30 Anna Schmidt, Ben')
    expect(saidIn(talk!.heading, talk!.text, 'How long may it stay?')).toMatchObject({ speaker: 'Anna Schmidt', second: 750 })
    expect(saidIn(talk!.heading, talk!.text, '14 days, & **30** for members.')).toMatchObject({ speaker: 'Ben', second: 756 })
    // as somebody copied it from the page: without marks, in other letters, with the name before it
    expect(saidIn(talk!.heading, talk!.text, '14 DAYS, & 30 for members. No longer.')).toMatchObject({ speaker: 'Ben', second: 756 })
    expect(saidIn(talk!.heading, talk!.text, '**Ben** (00:12:36): 14 days, & **30** for members.')).toMatchObject({ speaker: 'Ben', second: 756 })
    expect(saidIn(talk!.heading, talk!.text, 'Hm.')).toMatchObject({ speaker: null, second: 760 })
  })

  test('one voice stands in the heading, and a name may have a comma', () => {
    expect(saidIn(alone!.heading, alone!.text, 'A long time later.')).toMatchObject({ speaker: 'Schmidt, Anna', second: 1000 })
    expect(saidIn(nobody!.heading, nobody!.text, 'Nobody.')).toMatchObject({ speaker: null, second: 3661 })
    expect(saidIn('100:00:01 Anna', 'x', 'x')).toMatchObject({ speaker: 'Anna', second: 360_001 })
  })

  test('a block has one time for all of it: the place of the words says about when they were said, rather too early than too late', () => {
    const before = 'We talked about the shop for quite some time before anybody came to the point. '.repeat(8)
    const text = `${before}Refund within 14 days.\n\nAnd then the coffee.`
    const at = (quote: string, next?: number, of = text) => saidIn('00:10:00', of, quote, next)!.second
    // 632 letters are 37 seconds of somebody who speaks fast
    expect([at('Refund within 14 days.'), at('And then the coffee.'), at('We talked about the shop')]).toEqual([637, 638, 600])
    expect(saidIn('00:10:00 Anna', text, 'Refund within 14 days.')).toEqual({ speaker: 'Anna', second: 637, words: 'Refund within 14 days.' })
    // never in the next block, nor longer than a block may last
    expect([at('Refund within 14 days.', 630), at('Refund within 14 days.', 601), at('Refund within 14 days.', 9000)]).toEqual([629, 600, 637])
    expect(at('The end.', undefined, `${'x'.repeat(5000)} The end.`)).toBe(720)
    // it goes on in the next block; words nobody said, no words, and a text that is gone: the time of the block
    expect(at('Refund within 14 days. And then the coffee. It was cold, and nobody drank it.')).toBe(637)
    expect([at('We never said this.'), at(''), saidIn('00:10:00', null, 'Refund within 14 days.')!.second]).toEqual([600, 600, 600])
    // a sign of Chinese is a syllable: 98 of them are not said in five seconds
    expect(at('十四天内退款。', undefined, `${'我们谈了很久。'.repeat(14)}十四天内退款。`)).toBe(617)
  })

  test('after a pause the words get a time of their own', () => {
    const talk = (...lines: SpokenLine[]) => headings(transcriptMarkdown(lines))
    // nobody is named, and one voice alone: line() lasts a second
    expect(talk(line(5, null, 'Good morning.'), line(15, null, 'Prices.'), line(26, null, 'Without tax.'), line(30, null, 'Yes.'))).toEqual(['## 00:00:05', '## 00:00:26'])
    expect(talk(line(5, 'Anna', 'Good morning.'), line(40, 'Anna', 'Prices.'))).toEqual(['## 00:00:05 Anna', '## 00:00:40 Anna'])
    // a line that is still being said is no pause, and neither is one of which only the beginning is known
    expect(talk({ start: 5, end: 30, speaker: null, text: 'A long word.' }, line(31, null, 'Yes.'))).toEqual(['## 00:00:05'])
    expect(talk({ start: 5, end: 5, speaker: null, text: 'We talked about the shop for quite some time. '.repeat(6) }, line(30, null, 'Yes.'))).toEqual(['## 00:00:05'])
    // two voices share their block all the same: question and answer stay together, and each turn has its time
    expect(transcriptMarkdown([line(5, 'Anna', 'How long?'), line(40, 'Ben', '14 days.'), line(70, 'Ben', 'No longer.')])).toBe('## 00:00:05 Anna, Ben\n\n**Anna** (00:00:05): How long?\n\n**Ben** (00:00:40): 14 days.\n\n**Ben** (00:01:10): No longer.\n')
  })

  test('words over two turns begin in the first; a turn that was cut in two is one', () => {
    const over = 'How long may it stay before the customer has to bring it back to us?'
    const text = `**Anna** (00:00:02): Hello.\n\n**Ben** (00:00:05): Now. ${over}\n\nAnd what does that cost?\n\n**Anna** (00:00:09): Nothing.`
    expect(saidIn('00:00:02 Anna, Ben', text, `${over} And what does that cost? Nothing.`)).toMatchObject({ speaker: 'Ben', second: 5 })
    expect(saidIn('00:00:02 Anna, Ben', text, 'And what does that cost?')).toMatchObject({ speaker: 'Ben', second: 5 })
    expect(saidIn('00:00:02 Anna, Ben', text, 'Nothing. And the rest of it stood in the next block.')).toMatchObject({ speaker: 'Anna', second: 9 })
  })

  test('without the words only the time of the block is known, and nobody is made up', () => {
    expect(saidIn(talk!.heading, talk!.text, 'We never said this.')).toMatchObject({ speaker: null, second: 750 })
    expect(saidIn(talk!.heading, null, 'How long may it stay?')).toMatchObject({ speaker: null, second: 750 })
    expect(saidIn('00:16:40 Anna', null, 'A long time later.')).toMatchObject({ speaker: 'Anna', second: 1000 })
  })

  test('the lines of a block as a page shows them: time, name and words, and what goes on without them', () => {
    const words = (heading: string, text: string) => shownLines(heading, text)?.map((l) => [l.second, l.speaker, l.isGoingOn, text.slice(l.from, l.to)])
    expect(words(talk!.heading, talk!.text)).toEqual([
      [750, 'Anna Schmidt', false, 'How long may it stay?'],
      [756, 'Ben', false, '14 days, & **30** for members. No longer.'],
      [760, null, false, 'Hm.'],
    ])
    // whether the time is the line's own, or the one of the whole block
    expect([talk!, alone!, nobody!].map((b) => shownLines(b.heading, b.text)!.map((l) => l.isOfBlock))).toEqual([[false, false, false], [true], [true]])
    // one voice, whose turn has two paragraphs; nobody who is named; a voice that is not known among others
    expect(words('00:20:10 Anna', 'First this.\n\nThen that.')).toEqual([[1210, 'Anna', false, 'First this.'], [1210, 'Anna', true, 'Then that.']])
    expect(words('00:20:10', 'Somebody said it.')).toEqual([[1210, null, false, 'Somebody said it.']])
    expect(words('00:00:01 Anna, Unknown speaker', '**Anna** (00:00:01): Yes.\n\n**Unknown speaker** (00:00:04): No.')).toEqual([[1, 'Anna', false, 'Yes.'], [4, null, false, 'No.']])
    // a part of a block that begins in the middle of a turn: nobody is made up
    expect(words('00:00:01 Anna, Ben', 'and so on.\n\n**Ben** (00:00:09): Good.')).toEqual([[1, null, false, 'and so on.'], [9, 'Ben', false, 'Good.']])
    expect(words('Rules', 'Fourteen days.')).toBeUndefined()
    expect(shownLines('00:00:01', '')).toEqual([])
  })

  test('the heading of a block without the names: the time stays, and every other heading is as it was', () => {
    for (const [heading, time] of [['00:12:30 Anna Schmidt, Ben', '00:12:30'], ['100:00:01 Anna', '100:00:01'], ['00:12:30', '00:12:30']] as const) expect(headingWithoutName(heading)).toBe(time)
    for (const heading of ['Rules', '', '10:30 Agenda', '1:02:03 Anna', 'At 00:12:30 Anna']) expect(headingWithoutName(heading)).toBe(heading)
  })

  test('any other heading is no meeting', () => {
    for (const heading of ['Rules', '', '10:30 Agenda', '1:02:03 Anna', 'At 00:12:30 Anna']) expect(saidIn(heading, talk!.text, 'How long may it stay?')).toBeNull()
  })

  test('a source that names the whole line: its words have no marks, and the sentence stands without the name', () => {
    const words = (quote: string, text = talk!.text) => saidIn(talk!.heading, text, quote)
    const ben = { speaker: 'Ben', second: 756, words: '14 days, & 30 for members.' }
    expect(words('Ben (00:12:36): 14 days, & 30 for members.')).toEqual(ben)
    expect(words('**Ben** (00:12:36): 14 days, & 30 for members.')).toEqual(ben)
    // named otherwise since then: the time finds it
    expect(words('Speaker 2 (00:12:36): 14 days, & 30 for members.')).toEqual(ben)
    // it begins in the turn before, whose end stands there: nothing of it is taken away
    for (const quote of ['may it stay? Ben (00:12:36): 14 days, & 30', 'stay? Speaker 2 (00:12:36): 14 days']) expect(words(quote)).toEqual({ speaker: 'Anna Schmidt', second: 750, words: quote })
    // the turn before ends with the name that follows
    expect(saidIn('00:00:01 Anna, Ben Weber', '**Anna** (00:00:01): Then ask Ben\n\n**Ben Weber** (00:00:04): Fourteen days.', 'Ben Weber (00:00:04): Fourteen days.')).toEqual({ speaker: 'Ben Weber', second: 4, words: 'Fourteen days.' })
    // a time in brackets that is no turn's, and words that nobody said then
    for (const quote of ['It stands there (00:12:37): 14 days', 'Ben (00:12:36): never']) expect(words(quote)).toEqual({ speaker: null, second: 750, words: quote })
    expect(words('14 days, & 30')!.words).toBe('14 days, & 30')
  })
})

test('a time as a person reads it, with hours only after the first one', () => {
  expect([0, 9, 61, 756, 3599, 3600, 3723, 36_000].map(clockOf)).toEqual(['0:00', '0:09', '1:01', '12:36', '59:59', '1:00:00', '1:02:03', '10:00:00'])
})
