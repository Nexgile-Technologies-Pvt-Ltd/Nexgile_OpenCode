import { expect, test } from 'bun:test'
import { ticketKeysIn } from '../groups.ts'

test('the keys of tickets in a text, as each tracker writes them', () => {
  expect(ticketKeysIn('See SHOP-12, #14, shop#12, contoso/shop#12 and contoso&5; shop-12 again.')).toEqual(['SHOP-12', '#14', 'SHOP#12', 'CONTOSO/SHOP#12', 'CONTOSO&5'])
  expect(ticketKeysIn('SHOP-12a, x/SHOP-1 and A-B-3')).toEqual([])
})

test('a key in Chinese, Japanese and Korean, where no space stands between it and the words', () => {
  expect(ticketKeysIn('修复SHOP-12和#14的问题')).toEqual(['SHOP-12', '#14'])
  expect(ticketKeysIn('これはSHOP-12と同じ')).toEqual(['SHOP-12'])
  expect(ticketKeysIn('contoso/shop#12를 고침')).toEqual(['CONTOSO/SHOP#12'])
  // the name of a project can be Korean itself, and then both may be meant
  expect(ticketKeysIn('쇼핑#12 고침')).toEqual(['쇼핑#12', '#12'])
})
