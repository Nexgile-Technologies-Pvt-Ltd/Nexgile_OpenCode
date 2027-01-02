import { expect, test } from 'bun:test'
import { readNewAddresses } from '../index.ts'

const pairs = (text: string) => {
  const read = readNewAddresses(text)
  return read.ok ? read.lines.map(({ line, before, now }) => `${line} ${before} ${now}`) : read.why
}

test('a list as people save it: with any of the usual separators, titles or not, quotes, empty lines, spaces and the ends of lines of Windows', () => {
  expect(pairs('mia@before.test,mia@now.test\nben@before.test,ben@now.test')).toEqual(['1 mia@before.test mia@now.test', '2 ben@before.test ben@now.test'])
  expect(pairs('\ufeffAlte Adresse;Neue Adresse\r\n"mia@before.test";"M.Meier@now.test"\r\n\r\n ben@before.test ; ben@now.test ;\r\n')).toEqual(['2 mia@before.test M.Meier@now.test', '4 ben@before.test ben@now.test'])
  expect(pairs('before\tnow\nmia@before.test\tmia@now.test\n')).toEqual(['2 mia@before.test mia@now.test'])
  expect(pairs("o'neil+x@before.test|jörg@münchen.test")).toEqual(["1 o'neil+x@before.test jörg@münchen.test"])
})

test('a list that says two things, or nothing, is not used at all', () => {
  expect(pairs('')).toBe('there is no address in it')
  expect(pairs('before,now\n')).toBe('there is no address in it')
  expect(pairs('mia@before.test\n')).toBe('line 1 does not have two cells: the address of before and the one of now')
  expect(pairs('mia@before.test,mia@now.test\nben@before.test,\n')).toBe('line 2 does not have two cells: the address of before and the one of now')
  expect(pairs('mia@before.test,mia@now.test,Mia\n')).toBe('line 1 does not have two cells: the address of before and the one of now')
  expect(pairs('mia@before.test,mia@now.test\nname,now\n')).toBe('"name" in line 2 is not an email address')
  expect(pairs('mia@before.test,mia@now.test\nben@before.test,ben now.test\n')).toBe('"ben now.test" in line 2 is not an email address')
  expect(pairs('mia@before.test,mia@now.test\nkim@before.test,kim@now.test\nMia@Before.test,mia.m@now.test\n')).toBe('line 1 and line 3 both say what becomes of Mia@Before.test')
  expect(pairs('mia@before.test,office@now.test\nben@before.test,Office@now.test\n')).toBe('line 1 and line 2 give two people the same address, Office@now.test')
  expect(pairs('mia@before.test,"mia@now.test\n')).toBe('in line 1 a cell begins with " and does not end')
})
