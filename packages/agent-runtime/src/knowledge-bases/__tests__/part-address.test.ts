import { describe, expect, test } from 'bun:test'
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import { addressOfPart } from '../part-address.ts'

const PAGE = { address: 'https://help.example.com/guides/1/', source: 's', type: TYPES.markdown, page: { mark: 'm', notes: [], noticed: [], marks: [], anchors: { 'Guide 1': 'top', 'Guide 1 > What to do': 'steps', 'Guide 1 > Größe': 'größe & mehr' } } }

describe('the address of a part', () => {
  test('of a page of a website is that of its heading, or of the one above that has a name', () => {
    expect(['Guide 1 > What to do', 'Guide 1 > What to do > By post', 'Guide 1 > Other', 'Guide 1 > Größe', 'Other', '', '__proto__', 'toString'].map((place) => addressOfPart(PAGE, place))).toEqual([
      'https://help.example.com/guides/1/#steps', 'https://help.example.com/guides/1/#steps', 'https://help.example.com/guides/1/#top', 'https://help.example.com/guides/1/#gr%C3%B6%C3%9Fe%20&%20mehr',
      PAGE.address, PAGE.address, PAGE.address, PAGE.address,
    ])
  })

  test('of a PDF file of a website is its page', () => {
    const file = { address: 'https://help.example.com/prices.pdf', source: 's', type: TYPES.pdf }
    expect(['Page 12', 'Page x', ''].map((place) => addressOfPart(file, place))).toEqual([`${file.address}#page=12`, file.address, file.address])
  })

  test('of what a person has brought is what that person has said', () => {
    expect(addressOfPart({ address: 'https://intranet.example.com/a.pdf', source: null, type: TYPES.pdf }, 'Page 2')).toBe('https://intranet.example.com/a.pdf')
    expect(addressOfPart({ address: null, source: 's', type: TYPES.pdf }, 'Page 2')).toBeNull()
    // written down before there was any of this
    expect(addressOfPart({}, 'Page 2')).toBeNull()
  })
})
