import { describe, expect, it } from 'bun:test'
import { firstLetter } from '../first-letter'

describe('the letter of a workspace without a picture', () => {
  it('is the first letter or digit of the name, in any script', () => {
    expect(['rail tickets', '  delays', '3 stations', 'éclair', '张敏', 'поезд', '(Test) lines', '🚆 trains', '𝔸lpha'].map(firstLetter))
      .toEqual(['R', 'D', '3', 'É', '张', 'П', 'T', 'T', '𝔸'])
  })

  it('is one whole sign for a name of signs alone, and W for no name', () => {
    expect(['🚆🚉', '— —', '', '   ', null, undefined].map(firstLetter)).toEqual(['🚆', '—', 'W', 'W', 'W', 'W'])
  })
})
