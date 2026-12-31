import { describe, expect, test } from 'bun:test'
import { FEATURE_CHECKS } from '../../src/browser-support/check.ts'
import { withoutColorMixCondition } from '../color-mix.ts'

describe('the condition of color-mix() in the built styles', () => {
  test('goes, and what stands in it stays, in a rule and around one', () => {
    expect(withoutColorMixCondition('.a{color:red;@supports (color:color-mix(in lab, red, red)){color:color-mix(in srgb, red 5%, blue)}}.b{top:0}'))
      .toBe('.a{color:red;color:color-mix(in srgb, red 5%, blue)}.b{top:0}')
    expect(withoutColorMixCondition('@supports (color: color-mix(in lab, red, red)) {\n  .a { content: "}"; }\n  .b\\{ { top: 0; } /* } */\n}\n.c{top:1px}'))
      .toBe('\n  .a { content: "}"; }\n  .b\\{ { top: 0; } /* } */\n\n.c{top:1px}')
  })

  test('every other condition stays, and so do styles that end too early', () => {
    for (const css of ['@supports (color:lab(0% 0 0)){.a{top:0}}', '@supports (color:color-mix(in lab, red, red)) and (top:0){.a{top:0}}', '@supports (color:color-mix(in lab, red, red)){.a{top:0}']) expect(withoutColorMixCondition(css)).toBe(css)
  })

  test('the app asks for a browser that has it', () => {
    expect(FEATURE_CHECKS.find(({ id }) => id === 'css-color-mix')).toMatchObject({ required: true })
  })
})
