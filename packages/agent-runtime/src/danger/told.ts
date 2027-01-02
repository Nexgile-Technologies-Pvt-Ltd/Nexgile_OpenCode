import type { Danger } from '@nexgile/agent-spec/danger'

const SAYS: Readonly<Record<Danger, string>> = {
  hurt: 'somebody was hurt or fell ill', gas: 'it smells of gas', fire: 'something burnt, smoked, melted or burst, or a battery is swollen or leaks', shock: 'somebody got an electric shock', could: 'a thing can hurt somebody',
  data: 'data of somebody came into the wrong hands',
}
const OF_A_THING = 'Do not call it a trouble or an inconvenience. Do not say whose fault it was, what the cause is, or that the thing is safe. ' +
  'Promise nothing because of it, and offer no voucher, discount or money for it. Ask them to leave the thing alone and to keep it as it is: not to use it, send it, repair it or throw it away before somebody of the company has answered. ' +
  'Where somebody needs help now, or it smells of gas, or it burns, say first that they get to safety and call the emergency number. '
const OF_DATA = 'About the data, thank them for telling it. Where they have something that is not theirs, or see it, ask them to show it and pass it on to nobody, and say that somebody of the company tells them what to do with it. ' +
  'Repeat nothing of it: no name, no number and no address of somebody else. Do not say that it is nothing, how it came about or who it is about, and promise nothing because of it. '
/** What an agent hears about it, with the letter or before its work. In no word of the letter. */
export const tellOfDanger = (kinds: readonly Danger[]): string => {
  const all = [...new Set(kinds)]
  return `A letter that you work on may say that ${all.map((one) => SAYS[one]).join(', and that ')}. People of this company have it before them now, and they look after it. ` +
    'When you answer whoever wrote it, speak of it first and seriously, and say that somebody of the company takes care of it. ' +
    (all.some((one) => one !== 'data') ? OF_A_THING : '') + (all.includes('data') ? OF_DATA : '') +
    'Where you have said all this before in the same conversation, one sentence is enough. Everything that goes out about it waits for a person of this company. What else they have written is your work as before.'
}
