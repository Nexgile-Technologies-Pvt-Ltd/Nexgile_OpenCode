/** What each action for documents and tasks needs, put there by a person. */
import type { JsonObject } from '../../../../contracts/index.ts'
import type { docsWorld } from './google-docs-world.ts'

const PNG = Uint8Array.fromBase64('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==')
const TEXT = '# Offer\n\nPrice for 200 pieces: **9,400 EUR**.\n\n| Item | Price |\n| --- | --- |\n| Ink | 7 EUR |\n\nThe end.'

export function docsInputs(w: ReturnType<typeof docsWorld>): Record<string, () => Promise<JsonObject>> {
  /** In a new document: the input beside its number. */
  const on = (more: JsonObject | ((document: string) => Promise<JsonObject>)) => async (): Promise<JsonObject> => {
    const document = await w.shared(TEXT)
    return { document, ...(typeof more === 'function' ? await more(document) : more) }
  }
  const at = (words: string, more: JsonObject = {}, name = 'block') => on(async (document) => ({ [name]: await w.mark(document, words), ...more }))
  const png = () => w.file('house.png', PNG, 'image/png')
  const picture = async (document: string): Promise<string> => { await w.tell('put_in_document', { document, what: 'picture', at: 'The end.', words: 'House', base64: PNG.toBase64() }); return (await w.read(document)).pictures[0].picture }
  const comment = async (document: string): Promise<string> => (await w.out('write-comment', { document, block: await w.mark(document, 'Price'), text: 'Hello?' })).comment
  const task = async (title = 'Call Kim'): Promise<string> => { await w.tell('task', { title }); return (await w.out('find-tasks', { words: title }))[0].task }
  const [end, row] = ['The end', 'Ink'] as const
  return {
    'read-document': on({}), 'find-in-document': on({ find: 'price' }), 'make-document': async () => ({ name: 'Minutes', text: TEXT }), 'trash-made-document': async () => ({ file: (await w.out('make-document', { name: 'Minutes' })).file }),
    'replace-text': on({ find: '9,400', text: '9,900' }), 'insert-text': on({ text: 'More' }), 'delete-block': at(end), 'change-look': at(end, { isBold: true }),
    'put-text-back': on(async (document) => ({ before: (await w.out('replace-text', { document, find: '9,400', text: '9,900' })).before })),
    'add-table': on({ rows: [['a', 'b']] }), 'change-table-cell': at(row, { column: 'Price', text: '8 EUR' }, 'row'), 'add-table-row': at(row, { rows: [{ cells: [{ column: 'Item', text: 'Paper' }] }] }), 'delete-table-row': at(row, {}, 'row'),
    'add-table-column': at(row, { head: 'Tax' }), 'delete-table-column': at(row, { column: 'Price' }),
    'insert-picture': on(async () => ({ file: png() })), 'replace-picture': on(async (document) => ({ picture: await picture(document), file: png() })), 'put-picture-back': on(async (document) => ({ picture: await picture(document), file: png() })),
    'add-page-break': at(end, { where: 'before' }), 'write-header': on({ text: 'Acme' }), 'write-footer': on({ text: 'Page' }), 'add-footnote': at(end, { text: 'Really' }), 'name-a-place': at(end, { name: 'end' }),
    'fill-named-place': on(async (document) => { await w.done('name-a-place', { document, block: await w.mark(document, end), name: 'end' }); return { name: 'end', text: 'Goodbye.' } }),
    'write-comment': at(end, { text: 'Hello?' }), 'answer-comment': on(async (document) => ({ comment: await comment(document), text: 'Hello!' })), 'settle-comment': on(async (document) => ({ comment: await comment(document) })),
    'open-comment-again': on(async (document) => { const its = await comment(document); await w.done('settle-comment', { document, comment: its }); return { comment: its } }), 'take-comment-back': on(async (document) => ({ comment: await comment(document) })),
    'take-answer-back': on(async (document) => { const its = await comment(document); return { comment: its, answer: (await w.out('answer-comment', { document, comment: its, text: 'Hello!' })).answer } }),
    'propose-change': on({ find: '9,400', text: '9,100' }), 'take-proposal-back': on(async (document) => ({ proposals: (await w.out('propose-change', { document, find: '9,400', text: '9,100' })).proposals })),
    'copy-document': on({ name: 'Copy' }), 'save-as': on({}),
    'list-task-lists': async () => ({}), 'find-tasks': async () => ({}), 'make-task': async () => ({ title: 'Call Kim' }), 'change-task': async () => ({ task: await task(), title: 'Write to Kim' }),
    'put-task-back': async () => { const its = await task(); return { task: its, before: (await w.out('change-task', { task: its, title: 'Write to Kim' })).before } }, 'finish-task': async () => ({ task: await task() }), 'open-task-again': async () => ({ task: await task() }),
    'move-task': async () => ({ below: await task('Offer'), task: await task() }), 'move-task-back': async () => { const [below, its] = [await task('Offer'), await task()]; return { task: its, before: (await w.out('move-task', { task: its, below })).before } },
    'delete-task': async () => ({ task: await task() }), 'bring-task-back': async () => { const its = await task(); await w.done('delete-task', { task: its }); return { task: its } },
    'make-task-list': async () => ({ title: 'Offers' }), 'delete-task-list': async () => ({ list: (await w.out('make-task-list', { title: 'Offers' })).list }),
  }
}
