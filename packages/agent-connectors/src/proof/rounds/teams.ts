/** Teams: what is written in a channel and in a chat, and a team of its own, from its first channel to its archive. */
import { about, type Ask, type Here, type Round } from '../round.ts'
import { has } from './help.ts'

/** What nobody can make for the check: a picture comes into a message only by hand, and Teams writes down only what people have said. */
export const TEAMS_ASKS: Readonly<Record<string, Ask>> = {
  channel: {
    title: { en: 'The link of a channel in Teams. The check writes there and takes everything back, and Teams keeps a line that says so', de: 'Der Link eines Kanals in Teams. Die Prüfung schreibt dort und nimmt alles zurück. Teams lässt eine Zeile stehen, die das sagt' },
    example: 'https://teams.microsoft.com/l/channel/19%3A…', pattern: '^https://teams\\.',
  },
  picture: {
    title: { en: 'The link of a message in this channel that has a picture in its text. The check only reads it', de: 'Der Link einer Nachricht in diesem Kanal, die ein Bild im Text hat. Die Prüfung liest sie nur' },
    example: 'https://teams.microsoft.com/l/message/19%3A…', pattern: '^https://teams\\.',
  },
  meeting: {
    title: { en: 'The link to join an online meeting of yours of which there is a transcript. The check only reads it', de: 'Der Link zur Teilnahme an einer eigenen Online-Besprechung, von der es ein Transkript gibt. Die Prüfung liest es nur' },
    example: 'https://teams.microsoft.com/l/meetup-join/19%3A…', pattern: '^https://teams\\.',
  },
}

/** Nobody but an administrator of Microsoft 365 deletes a chat or a team. The team lies in the archive at the end. */
export const TEAMS_LAST = ['make-team', 'make-chat']
export const TEAMS_BACK: Round['back'] = {
  'post-in-channel': ({ channel, message, answerTo }) => ['take-message-back', { channel, message, answerTo: answerTo ?? undefined }],
  'answer-in-thread': ({ channel, message, answerTo }) => ['take-message-back', { channel, message, answerTo }],
  'write-in-chat': ({ chat, message }) => ['take-message-back', { chat, message }],
  'make-online-meeting': ({ meeting }) => ['cancel-online-meeting', { meeting }],
}
/** Only a person has teams, chats and meetings of their own, so a connection that is a program does nothing here. */
export const TEAMS_ACTIONS = [
  'list-teams', 'read-team', 'find-channels', 'find-chats', 'list-members', 'read-channel-messages', 'read-answers', 'read-chat-messages', 'read-message', 'read-message-picture', 'find-messages', 'read-meeting-notes',
  'post-in-channel', 'answer-in-thread', 'write-in-chat', 'change-message', 'put-message-back', 'take-message-back', 'bring-message-back', 'react-to-message', 'take-reaction-back',
  'make-team', 'change-team', 'put-team-back', 'archive-team', 'bring-team-back', 'make-channel', 'change-channel', 'put-channel-back', 'delete-channel', 'make-chat', 'add-member', 'remove-member', 'make-online-meeting', 'cancel-online-meeting',
]

export async function teamsRound(here: Here): Promise<void> {
  const { read, make, change, start, part, pick, given, name, mark, account, at } = here

  await part(async () => {
    const { channel } = pick(await read('find-channels', {}), (one: any) => one.link !== null && String(given('channel')).startsWith(one.link.split('?')[0]), 'this channel')
    const first = await make('post-in-channel', { channel, subject: name('a message'), text: name('a **message** & more <b>') })
    const { message } = first
    const answer = await make('answer-in-thread', { channel, message, text: name('an answer') })
    await read('read-message', { channel, message }, { has: { subject: name('a message'), text: (text: string) => text.replaceAll('\\', '') === name('a **message** & more <b>') } })
    await read('read-channel-messages', { channel, since: at(-30) }, { within: '1m', has: about([message, answer.message], (all: any[]) => [message, answer.message].every((one) => all.some((each) => each.message === one))) })
    await read('read-answers', { channel, message }, { within: '1m', has: has('message', answer.message) })
    await start('message-came', { channel, words: mark, own: true }, { message }, { within: '5m' })
    const { before, now } = await change('change-message', { channel, message, text: name('a changed message') })
    await read('read-message', { channel, message }, { within: '1m', has: { text: name('a changed message') } })
    await change('put-message-back', { channel, message, before, now })
    await change('react-to-message', { channel, message, sign: '👍' })
    await read('read-message', { channel, message }, { within: '1m', has: { reactions: (all: any[]) => all.some(({ sign }) => sign === '👍') } })
    await change('take-reaction-back', { channel, message, sign: '👍' })
    const its = { channel, message: answer.message, answerTo: message }
    await change('take-message-back', its)
    await read('read-message', its, { within: '1m', has: { isDeleted: true, text: '' } })
    await change('bring-message-back', its)
    await read('find-messages', { words: mark }, { within: '30m', has: has('message', message) })
  })
  await part(async () => {
    const its = { channel: given('channel'), message: given('picture') }
    const { pictures } = await read('read-message', its, { has: { pictures: (all: any[]) => all.length > 0 } })
    await read('read-message-picture', { ...its, picture: pick(pictures, () => true, 'a picture in this message') })
  })

  await part(async () => {
    const { team } = await make('make-team', { name: name('a team'), about: 'A check.', firstChannel: 'Invoices' })
    await read('list-teams', { words: name('a team') }, { within: '2m', has: has('team', team) })
    const changed = await change('change-team', { team, about: 'Another check.' })
    await read('read-team', { team }, { within: '2m', has: { about: 'Another check.', name: name('a team') } })
    await change('put-team-back', { team, before: changed.before, now: changed.now })
    await change('add-member', { team, person: given('colleague') })
    await read('list-members', { team }, { within: '2m', has: (all: any[]) => all.length === 2 })
    await change('remove-member', { team, person: given('colleague') })
    const { channel } = await change('make-channel', { team, name: 'Orders', about: 'A check.' })
    const renamed = await change('change-channel', { channel, name: 'New orders' })
    await change('put-channel-back', { channel, before: renamed.before, now: renamed.now })
    await change('delete-channel', { channel })
    await change('archive-team', { team })
    await change('bring-team-back', { team })
    // so nobody can write in it any more
    await change('archive-team', { team })
  })

  await read('find-chats', {})
  await part(async () => {
    const { chat, message } = await make('write-in-chat', { person: given('colleague'), text: name('a message') })
    await read('read-chat-messages', { chat, since: at(-30) }, { within: '1m', has: has('message', message) })
    // a chat of two people has no name, and a message in it no channel
    await read('find-chats', {}, { within: '1m', has: has('chat', chat) })
    await read('find-messages', { words: mark }, { within: '30m', has: has('message', message) })
    await make('make-chat', { people: [given('colleague'), account.name], name: name('a chat') })
  })
  await part(async () => {
    const { meeting } = await make('make-online-meeting', { title: name('a meeting'), start: at(1_440), end: at(1_470) })
    await change('cancel-online-meeting', { meeting })
  })
  await read('read-meeting-notes', { meeting: given('meeting') }, { has: (all: any) => all.text !== '' })
}
