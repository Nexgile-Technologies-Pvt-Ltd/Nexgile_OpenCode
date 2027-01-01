/** SCN-7: the section about public code in the text of a pull request. */
import { describe, expect, it } from 'bun:test'
import { withCodeCheck } from '../code-check.ts'

const BODY = 'The price is right.\n\n## Testing\n\nRan them.'

describe('the section about public code', () => {
  it('comes to the end, is replaced in its place, and goes when there is nothing to say', () => {
    const once = withCodeCheck(BODY, '### One')
    expect(once).toBe(`${BODY}\n\n<!-- nexgile-public-code -->\n### One\n<!-- /nexgile-public-code -->`)
    const edited = `${once}\n\nA line that a person added.`
    const twice = withCodeCheck(edited, '### Two')
    expect(twice).toContain('### Two')
    expect(twice).not.toContain('### One')
    expect(twice.match(/<!-- nexgile-public-code -->/g)).toHaveLength(1)
    expect(withCodeCheck(twice, '')).toBe(`${BODY}\n\nA line that a person added.`)
    expect(withCodeCheck(withCodeCheck(once, '### One'), '### One')).toBe(once)
  })

  it('an empty text, and one without the section', () => {
    expect(withCodeCheck('', '### One')).toStartWith('<!-- nexgile-public-code -->')
    expect(withCodeCheck(BODY, '')).toBe(BODY)
    expect(withCodeCheck('', '')).toBe('')
  })

  it('a section whose end was cut off by the Git server is written anew', () => {
    const cut = withCodeCheck(BODY, 'x'.repeat(200)).slice(0, 150)
    expect(withCodeCheck(cut, '### New')).toBe(withCodeCheck(BODY, '### New'))
  })

  it('takes no word of a person: a short sentence where there is no room, else nothing', () => {
    const long = 'y'.repeat(3_800)
    expect(withCodeCheck(long, 'z'.repeat(500), 4_000)).toStartWith(`${long}\n\n<!-- nexgile-public-code -->\n**New lines are like public code`)
    expect(withCodeCheck('y'.repeat(3_990), 'z'.repeat(500), 4_000)).toBe('y'.repeat(3_990))
  })
})
