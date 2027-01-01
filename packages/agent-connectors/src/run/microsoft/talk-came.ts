/**
 * A message that came into a channel, as a start. Microsoft tells programs of new messages too, and only with a certificate for texts and against
 * money for some of them (https://learn.microsoft.com/en-us/graph/teams-changenotifications-chatmessage), so the channel is asked every minute. The talks
 * come from the one that moved last, so a quiet channel costs one request.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, NotDone } from '../../calls/fill.ts'
import { isAddress, timeIn } from '../asking.ts'
import { isText, squeezed } from '../common.ts'
import type { AppFunction } from '../index.ts'
import { readTeams } from '../texts/teams-read.ts'
import { peopleWith } from './people.ts'
import { channelIn, numberOf } from './talk-places.ts'
import { type Message, shownMessage, TALKS, talksIn, writtenAt } from './talk-read.ts'

const MOST_TEXT = 20_000
/** More talks can move only while nobody has asked for a long time. */
const MOST_PAGES = 60

/** Whether the message names what `names` says: a person by their number, the channel or the team. */
const namesIn = ({ body, attachments, mentions }: Message, wanted: string): boolean =>
  readTeams(body, attachments ?? [], mentions ?? []).mentions.some(({ kind, id }) => kind === wanted || (kind === 'person' && id === wanted))

/** Each of the words as a whole one: "order" is not in "border". */
function hasWords(words: string): (text: string) => boolean {
  const wanted = squeezed(words).toLowerCase().split(' ').filter((word) => word !== '')
  const signs = wanted.map((word) => new RegExp(String.raw`(?<![\p{L}\p{N}])${RegExp.escape(word)}(?![\p{L}\p{N}])`, 'u'))
  return (text) => signs.every((sign) => sign.test(text.toLowerCase()))
}

const messagesSince: AppFunction = async (parts) => {
  const { input, run } = parts
  const channel = channelIn(input.channel)
  const [since, until] = [timeIn(run.since, 'since'), timeIn(run.until, 'until')]
  const mails = [input.from, input.names].filter(isText).filter((one) => one !== 'channel' && one !== 'team')
  const wrong = mails.find((mail) => !isAddress(mail.trim()))
  if (wrong !== undefined) throw new BadInput(`"${startOf(wrong, 100)}" is no mail address.`)
  const people = new Map((await peopleWith(parts, mails.map((mail) => mail.trim()))).map(({ id }, at) => [mails[at]!, id]))
  const me = input.own === true ? null : await parts.me()
  const isAbout = isText(input.words) ? hasWords(input.words) : () => true
  // the last look has seen everything before `since`, and what came after `until` is for the next one
  const { talks, goesOnAt } = await talksIn(parts, channel, { since, until: null }, { most: Infinity, withAnswers: input.answers !== false, pages: MOST_PAGES })
  if (goesOnAt !== null) throw new NotDone(`More than ${(MOST_PAGES * TALKS).toLocaleString('en-US')} talks of this channel have moved since the last look, and nobody can say which messages are new. A release in which this start has another channel or other words begins anew.`)
  const found = talks.flat().filter((one) => writtenAt(one) >= since && writtenAt(one) < until && !isText(one.deletedDateTime) && one.from?.user?.id !== me
    && (!isText(input.from) || one.from?.user?.id === people.get(input.from)) && (!isText(input.names) || namesIn(one, people.get(input.names) ?? input.names)))
    .map((one) => shownMessage(one, null)).filter(({ subject, text }) => isAbout(`${String(subject ?? '')}\n${String(text)}`))
  return {
    messages: found.sort((a, b) => Date.parse(String(a.writtenAt)) - Date.parse(String(b.writtenAt))).map(({ changedAt: _, isDeleted: __, reactions: ___, text, ...one }) => ({
      ...one, channel: numberOf(channel), talk: one.answerTo ?? one.message!, text: String(text).slice(0, MOST_TEXT).toWellFormed(),
    })),
  }
}

export const RUN: Readonly<Record<string, AppFunction>> = { 'message-came': messagesSince }
