/** The sentences of a draft: what was left out, what was guessed, and what only the person who is responsible can answer. */
import type { OpenPoint, Risk } from '../entry/index.ts'
import { USUAL_MOST } from './files.ts'
import type { CallNote } from './operations.ts'
import type { TakenOut } from './requests.ts'
import type { Note, NoteCode } from './shapes.ts'
import { agree, cleanLine, sayNames } from './words.ts'

/** Left out by these, so a call that needs the field cannot be made. */
const LEFT_OUT: ReadonlySet<NoteCode> = new Set(['circle', 'no_names', 'bad_name', 'too_deep', 'too_many', 'missing_part', 'file', 'file_in_list', 'longest_number'])

/** `is` for one field, and `are` for several. */
const be = (notes: readonly Note[], one: string, several: string): string => agree([...new Set(notes.map(({ field }) => field))], one, several)

const SENTENCES: Record<NoteCode, (names: string, notes: readonly Note[]) => string> = {
  circle: (names, notes) => `${names} would hold the same shape inside itself again. The draft leaves ${be(notes, 'it', 'them')} out.`,
  several_shapes: (names) => `${names} can have several forms. The draft has the fields of all of them, and needs only what all of them need.`,
  several_kinds: (names, notes) => `${names} can hold more than one kind of value. The draft takes the simplest: ${[...new Set(notes.map(({ more }) => more))].join(', ')}.`,
  empty_choice: (names, notes) => `${names} ${be(notes, 'has', 'have')} a list of choices, and one of them is empty. A list of choices here cannot have an empty one, so the draft takes any text, and says in the description what it can be.`,
  one_of_them: (_, notes) => `At least one of these is needed: ${[...new Set(notes.map(({ more }) => more))].join('; ')}. The draft cannot say that, so a call without all of them is only refused by the service.`,
  no_names: (names, notes) => `The file does not say what ${names} ${be(notes, 'holds', 'hold')}. The draft leaves ${be(notes, 'it', 'them')} out.`,
  bad_name: (names, notes) => `${names} ${be(notes, 'has a name', 'have names')} that a field cannot have here. The draft leaves ${be(notes, 'it', 'them')} out.`,
  too_deep: (names, notes) => `${names} ${be(notes, 'lies', 'lie')} too deep inside. The draft leaves ${be(notes, 'it', 'them')} out.`,
  too_many: (names, notes) => `${names} ${be(notes, 'has', 'have')} more fields than a draft can hold. Some are left out.`,
  missing_part: (names, notes) => `The description of ${names} is not in this file (${[...new Set(notes.map(({ more }) => more))].slice(0, 3).join(', ')}). The draft leaves ${be(notes, 'it', 'them')} out.`,
  file: (names, notes) => `${names} ${be(notes, 'is', 'are')} the content of a file. The draft leaves ${be(notes, 'it', 'them')} out.`,
  file_in_list: (names, notes) => `${names} ${be(notes, 'is', 'are')} a file inside of a list, as Base64. A call can only name a file that stands by itself, so the draft leaves ${be(notes, 'it', 'them')} out.`,
  base64_file: (names, notes) => `${be(notes, 'Is', 'Are')} ${names} ${be(notes, 'a file', 'files')}? The draft takes ${be(notes, 'it', 'them')} so, and the program makes the Base64. If not, take \`format: file\` out, and \`.base64\` where the call names ${be(notes, 'it', 'them')}.`,
  base64_text: (names, notes) => `${names} ${be(notes, 'is', 'are')} Base64, and nothing says that ${be(notes, 'it is a file', 'they are files')}. The draft takes ${be(notes, 'it', 'them')} as a text, as the service writes it. Write \`format: file\` if ${be(notes, 'it is one', 'they are files')}.`,
  deprecated: (names, notes) => `The file says that ${names} ${be(notes, 'goes', 'go')} away. The draft leaves ${be(notes, 'it', 'them')} out.`,
  long_number: (names) => `${names} can have up to 19 digits. A program holds at most 15 of a whole number exactly, and refuses a longer one. Ask whether such numbers happen, and take the field out if they do.`,
  longest_number: (names, notes) => `${names} ${be(notes, 'is a whole number', 'are whole numbers')} with more than 15 digits, which a program does not hold exactly. The draft leaves ${be(notes, 'it', 'them')} out, so that no wrong number gets through.`,
  currency: (names, notes) => `${names} ${be(notes, 'is', 'are')} money, in the currency that stands in ${sayNames([...new Set(notes.map(({ more }) => more ?? ''))])}.`,
  smallest_unit: (names, notes) => `${names} ${be(notes, 'is a whole number', 'are whole numbers')} beside a currency. Many services count the smallest unit there: 1050 is 10.50. Is it so here? A limit in money and a text for a person would be wrong a hundred times.`,
  orders: (names) => `The description of ${names} speaks to a model instead of a developer. The draft leaves this text out. Read it in the file, and ask where it comes from.`,
}

/** One point for each sort of note, with the names of the fields. `field` is the part of the entry: `input`, `output`, `fields`. */
export function pointsOfNotes(notes: readonly Note[], field: 'input' | 'output' | 'fields'): OpenPoint[] {
  const groups = new Map<NoteCode, Note[]>()
  for (const note of notes) groups.set(note.code, [...(groups.get(note.code) ?? []), note])
  const whole = { input: 'what is sent', output: 'the answer', fields: 'the record' }[field]
  return [...groups].map(([code, all]) => {
    const names = [...new Set(all.map((note) => note.field))]
    const says = names.every((name) => name === '') ? whole : sayNames(names.filter((name) => name !== ''))
    const sentence = SENTENCES[code](says, all)
    const stuck = field === 'input' && LEFT_OUT.has(code) && all.some((note) => note.needed)
    const risk: Risk = code === 'orders' ? 'high' : stuck || (field === 'input' && (code === 'several_shapes' || code === 'one_of_them' || code === 'smallest_unit')) ? 'middle' : 'low'
    const text = `${sentence[0] === '`' ? sentence : sentence[0]!.toUpperCase() + sentence.slice(1)}${stuck ? ' The service needs it, so add it before anybody uses this.' : ''}`
    if (code === 'currency') return { kind: 'guess', code, field, risk, text, value: Object.fromEntries(all.map((note) => [note.field, note.more ?? ''])), reason: 'The two fields stand side by side, and the names say it.' }
    if (code === 'smallest_unit') return { kind: 'question', code, field, risk, text }
    if (code === 'base64_file') return { kind: 'guess', code, field, risk, text, value: 'file', reason: [...new Set(all.map((note) => note.more))].join(' ') }
    if (code === 'several_kinds') return { kind: 'guess', code, field, risk, text, reason: 'The simplest kind can be read and written without knowing more.' }
    return { kind: 'warning', code, field, risk, text }
  })
}

export function pointOfCall(note: CallNote): OpenPoint {
  const warning = (field: string, risk: Risk, text: string): OpenPoint => ({ kind: 'warning', code: note.code, field, risk, text })
  switch (note.code) {
    case 'parameter_missing': return warning('input', 'middle', `One of its parameters is not described in this file: ${note.text}`)
    case 'not_in_address': return warning('input', note.needed ? 'middle' : 'low', `${sayNames(note.names)} ${agree(note.names, 'is a list or a group', 'are lists or groups')} in the address of the call, which the draft cannot write.${note.needed ? ' The service needs' : ' The draft leaves'} ${agree(note.names, 'it', 'them')}${note.needed ? '' : ' out'}.`)
    case 'header': return warning('call.headers', note.needed ? 'middle' : 'low', `The service ${note.needed ? 'needs' : 'knows'} the header ${sayNames(note.names)}. A header has a fixed value here: write ${agree(note.names, 'it', 'them')} into \`call.headers\`${note.needed ? '' : ` if you want ${agree(note.names, 'it', 'them')}`}.`)
    case 'cookie': return warning('call', 'middle', `The service needs the cookie ${sayNames(note.names)}. A call cannot send one.`)
    case 'body_unknown': return { kind: 'question', code: note.code, field: 'input', risk: note.needed ? 'middle' : 'low', text: 'Which fields are sent? The file does not name them.' }
    case 'body_ignored': return warning('input', 'middle', 'The file describes something that is sent with this read. A read only has an address, so the draft leaves it out.')
    case 'too_many_inputs': return warning('input', 'low', `There are more inputs than a draft can hold. These are left out: ${sayNames(note.names)}.`)
    case 'answer_unknown': return { kind: 'question', code: note.code, field: 'output', risk: 'middle', text: 'What comes back? The file does not name the fields of the answer, and a read has to say them.' }
    case 'from_example': return { kind: 'question', code: note.code, field: 'input', risk: 'middle', text: 'This comes from an example and not from a description. What else can be sent, what can be left out, and which values are possible?' }
    case 'answer_is_no_group': return warning('output', 'low', 'The answer is a list or a single value. The answer of an action is a group of fields, so the draft leaves it out.')
    case 'later': return { kind: 'question', code: note.code, field: 'check.late', risk: 'middle', text: 'The service answers "accepted" and does the work later. After what time is it done for certain?' }
    case 'read_by_name': return { kind: 'guess', code: note.code, risk: 'middle', text: 'Does this only read? The file does not say it. The draft takes it so, and a read needs no yes. If it changes something, make an action of it.', reason: `Its name begins with "${note.word}".` }
    case 'soap_header': return warning('call.soap.header', 'middle', `The service wants ${sayNames(note.names)} in the header of the message. ${agree(note.names, 'If it is a sign-in, it belongs', 'What is a sign-in belongs')} to the connection. Write everything else into \`call.soap.header\`.`)
    case 'message_number': {
      const once = 'Does it do the work only once when the same number comes again?'
      return {
        kind: 'question', code: note.code, field: 'key_sent_as', risk: 'middle',
        text: note.needed
          ? `The service wants a number in each message ("MessageID" of WS-Addressing), and the program writes a new one every time. ${once} Then add \`key_sent_as: { field: MessageID }\`. Until then the program never sends a lost call again by itself.`
          : `The service knows WS-Addressing, which has a number for each message ("MessageID"). ${once} Then write \`<a:MessageID xmlns:a="http://www.w3.org/2005/08/addressing"/>\` into \`call.soap.header\`, and \`key_sent_as: { field: MessageID }\`. Until then the program never sends a lost call again by itself.`,
      }
    }
    case 'not_in_xml': return warning('call.soap.body', note.needed ? 'middle' : 'low', `${sayNames(note.names)} ${agree(note.names, 'repeats', 'repeat')} in turns with other elements, or ${agree(note.names, 'is a list that lies', 'are lists that lie')} in several namespaces. The draft leaves ${agree(note.names, 'it', 'them')} out.${note.needed ? ` The service needs ${agree(note.names, 'it', 'them')}, so write the elements into \`call.soap.body\` before anybody uses this.` : ''}`)
    case 'always_sent': if (note.because === 'file') return warning('input', 'low', `The service can do without ${sayNames(note.names)}. The call names the file inside, so it always sends ${agree(note.names, 'this group', 'these groups')}, also an empty one. Ask whether the service takes that.`); return warning('input', 'low', `The service can do without ${sayNames(note.names)}. The draft always sends ${agree(note.names, 'it', 'them')}, because the elements inside lie in another namespace.`)
    case 'any_file': return { kind: 'question', code: note.code, field: 'input', risk: 'low', text: `Which kinds of files may ${sayNames(note.names)} be, and how large? The file does not say it. The draft takes every kind that is no program. Write \`types\` and \`max_bytes\` for others.` }
    case 'part_name': return { kind: 'guess', code: note.code, field: 'call.body', risk: 'middle', text: `It takes a form with a file, and the file of the service does not say how this part is called. Is it \`${note.name}\`?`, value: note.name, reason: 'Most services call it so.' }
    case 'json_parts': return { kind: 'guess', code: note.code, field: 'call.body', risk: 'low', text: `${sayNames(note.names)} ${agree(note.names, 'holds', 'hold')} more than one value. The draft sends ${agree(note.names, 'it as one part', 'each as one part')} of the form, in JSON. Does the service read ${agree(note.names, 'it', 'them')} so?`, reason: 'OpenAPI says so for a part that is a group.' }
    case 'answer_is_file': return { kind: 'guess', code: note.code, field: 'output', risk: 'low', text: `It answers with a file${note.types.length === 0 ? ', and the file does not say of which kind' : ` (${note.types.join(', ')})`}. The draft takes at most ${Math.round(USUAL_MOST / 1_000_000)} MB. Is that enough?`, value: USUAL_MOST, reason: 'Without another number the program takes no larger file.' }
    case 'no_address': return warning('call.path', 'middle', 'The file does not say at which address this service is. Ask the people of the service, and write the path of it here.')
    case 'renamed': return warning('input', 'low', `${sayNames(note.names)} ${agree(note.names, 'has another name', 'have other names')} here, because a field cannot be called so, or because two inputs would have the same name. The service gets the right one.`)
  }
}

const PLACES: Readonly<Record<TakenOut['where'], (name: string) => string>> = {
  header: (name) => `the header ${name}`, query: (name) => `"${name}" in the address`, path: () => 'a part of the address', address: (name) => (name === 'user' ? 'a name and a password in the address' : 'the address itself'),
  body: (name) => (name === '' ? 'the body' : `the field "${name}"`), cookie: () => 'the cookies', account: (name) => (name === 'user' ? 'a name and a password' : `the sign-in (${name})`),
}
/** Which keys stood in the examples of a file, for one sentence. Empty when there was none. */
export const sayTaken = (taken: readonly TakenOut[], most = 8): string => {
  const places = [...new Set(taken.map(({ where, name }) => PLACES[where](cleanLine(name, 60) ?? '?')))]
  if (places.length === 0) return ''
  return `Keys and passwords were taken out of ${[...places.slice(0, most), ...(places.length > most ? [`${places.length - most} more places`] : [])].join(', ')}. They belong to the connection, and no draft holds them.`
}
