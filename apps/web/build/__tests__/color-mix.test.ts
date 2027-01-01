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

  test('the plain colour goes that the other one covers, as Tailwind writes the two, and nothing else of the rule', () => {
    const MIXED = 'color-mix(in oklab, var(--x) 40%, transparent)'
    const read = (before: string, inside: string, behind = ''): string => withoutColorMixCondition(`${before}@supports (color:color-mix(in lab, red, red)){${inside}}${behind}`)
    expect(read('.a{top:0}.b\\/40{color:var(--x)}', `.b\\/40{color:${MIXED}}`)).toBe(`.a{top:0}.b\\/40{color:${MIXED}}`)
    expect(read('.b{\n  -webkit-tint: var(--x);\n  -webkit-tint: var(--x);\n  tint: var(--x);\n  top: 0;\n}\n\n', `\n  .b {\n    -webkit-tint: ${MIXED};\n    tint: ${MIXED};\n  }\n`, '.b{left:0}')).toBe(`.b{top: 0}\n  .b {\n    -webkit-tint: ${MIXED};\n    tint: ${MIXED};\n  }\n.b{left:0}`)
    expect(read('@media (hover:hover){.b:hover{color:var(--x)}', `.b:hover{color:${MIXED}}`, '}')).toBe(`@media (hover:hover){.b:hover{color:${MIXED}}}`)
  })

  test('a plain colour stays where the other one does not cover it', () => {
    const MIXED = 'color-mix(in oklab, var(--x) 40%, transparent)'
    for (const [before, inside] of [
      ['.a{color:var(--x)}', `.b{color:${MIXED}}`], ['.a .b{color:var(--x)}', `.b{color:${MIXED}}`], ['.b{color:var(--x)!important}', `.b{color:${MIXED}}`], ['.b{color:var(--x)}.c{top:0}', `.b{color:${MIXED}}`],
      ['.b{colors:var(--x)}', `.b{color:${MIXED}}`], ['.b{background:url(a;b)}', `.b{background:${MIXED}}`], ['.b{color:var(--x)}', `.b{color:${MIXED}}.c{color:${MIXED}}`],
    ] as const) expect(withoutColorMixCondition(`${before}@supports (color:color-mix(in lab, red, red)){${inside}}`)).toBe(before + inside)
  })

  test('every other condition stays, and so do styles that end too early', () => {
    for (const css of ['@supports (color:lab(0% 0 0)){.a{top:0}}', '@supports (color:color-mix(in lab, red, red)) and (top:0){.a{top:0}}', '@supports (color:color-mix(in lab, red, red)){.a{top:0}']) expect(withoutColorMixCondition(css)).toBe(css)
  })

  test('the app asks for a browser that has it', () => {
    expect(FEATURE_CHECKS.find(({ id }) => id === 'css-color-mix')).toMatchObject({ required: true })
  })
})
