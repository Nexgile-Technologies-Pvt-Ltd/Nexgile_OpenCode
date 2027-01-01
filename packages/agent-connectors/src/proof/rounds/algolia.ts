import type { Round } from '../round.ts'
import { has } from './help.ts'

/** One record of our own in an index that the person names: visitors can find it for as long as the check lasts. */
export const algolia: Round = {
  asks: {
    index: {
      title: {
        en: 'The name of an index into which the check may put one record for a moment. It finds it, changes it and deletes it again',
        de: 'Der Name eines Index, in den die Prüfung kurz einen Datensatz legen darf. Sie findet ihn, ändert ihn und löscht ihn wieder',
      },
      example: 'products',
    },
  },
  back: { 'add-records': ({ index, records }) => [['delete-records', { index, records }]] },
  async run({ given, read, make, change, choices, refused, part, name }) {
    const index = given('index')
    await read('list-indexes', { words: index }, { has: has('index', index) })
    await choices('index', {}, { has: has('value', index) })
    await read('read-settings-of-index', { index }, { has: { index } })
    await read('read-numbers-of-search', { index }, { has: { index } })

    await part(async () => {
      const { records } = await make('add-records', { index, records: [{ values: [{ field: 'name', value: name('a record') }, { field: 'note', value: 'Only a check.' }] }] })
      const record = records[0]
      await read('read-record', { index, record }, { within: '2m', has: { record, values: has('value', name('a record')) } })
      await read('find', { index, words: name('a record') }, { within: '2m', has: { records: has('record', record) } })
      await change('change-records', { index, records: [{ record, values: [{ field: 'note', value: 'Still only a check.' }] }] })
      await read('read-record', { index, record }, { within: '2m', has: { values: has('value', 'Still only a check.') } })
      await change('delete-records', { index, records: [record] })
    })
    await refused('read-record', { index, record: 'nobody-has-this' }, 'not_found')
  },
}
