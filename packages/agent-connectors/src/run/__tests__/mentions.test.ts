import { describe, expect, test } from 'bun:test'
import { decoded, outsideOfCode, withMentions } from '../mentions.ts'

const named = (text: string) => withMentions(text, (id, name) => `<${id}|${name}>`)

describe('somebody named in a Markdown text', () => {
  test('is written as the system names them, with "@" or without, however the name is written', () => {
    expect(named('Ask [@Mia](mention:mia) and [Adam \\[2\\]](mention:adam%20smith), not [a page](https://acme.test).')).toBe('Ask <mia|Mia> and <adam smith|Adam [2]>, not [a page](https://acme.test).')
    expect(named('[](mention:7)[@](mention:100%)')).toBe('<7|><100%|>')
  })
  test('stays what it is in code, and is found again behind it', () => {
    const mention = '[@Mia](mention:mia)'
    for (const code of [`\`${mention}\``, `\`\` a \` ${mention} \`\``, `\n\`\`\`md\n${mention}\n\`\`\`\n`, `\n~~~~\n${mention}\n~~~\n${mention}\n~~~~\n`]) expect(named(`${mention}${code}${mention}`)).toBe(`<mia|Mia>${code}<mia|Mia>`)
    // a fence that never ends holds everything below it
    expect(named(`a\n\`\`\`\n${mention}\n${mention}`)).toBe(`a\n\`\`\`\n${mention}\n${mention}`)
    // a single sign is no code
    expect(named(`a \` b ${mention}`)).toBe('a ` b <mia|Mia>')
  })
  test('of a system is found by its own pattern', () => {
    expect(outsideOfCode('See https://acme.test/people/mia, `https://acme.test/people/mia`', String.raw`https:\/\/acme\.test\/people\/(?<id>\w+)`, ({ id }) => `[@${id}](mention:${id})`)).toBe('See [@mia](mention:mia), `https://acme.test/people/mia`')
  })
  test('is found in a long text without taking long', () => {
    const start = performance.now()
    expect(named(`${'`'.repeat(3_000)} ${'[@a'.repeat(3_000)} ${'` '.repeat(3_000)}[@Mia](mention:mia)`)).toEndWith(')')
    expect(performance.now() - start).toBeLessThan(2_000)
  })
})

test('a number that is no part of an address stays what it is', () => {
  expect(['J%C3%BCrgen', '100%', '%E0%A4%A', 'a%20b'].map(decoded)).toEqual(['Jürgen', '100%', '%E0%A4%A', 'a b'])
})
