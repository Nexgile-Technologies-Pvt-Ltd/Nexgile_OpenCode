/** Finds the browser tests of the Console that hold a page to a time, by what they expect of a number of milliseconds. */
import ts from 'typescript'

export interface Measured {
  name: string
  /** What they compare, as they write it. */
  measures: string[]
  /** `@speed` stands on the test or on a group around it. */
  tagged: boolean
  hasOptions: boolean
  /** Where its name ends in the text. */
  after: number
}

/** A number that somebody waited for: the difference of two times, or what was kept of several. */
const OF_A_CLOCK = /^(?:await (?:timed|slowest)\b|Math\.(?:max|min)\(|(?:Date|performance)\.now\(\) -|(?:took|times|p50|p95|ms|slowest|opened|found|last)\b)/
/** Longer than this is a test that waits for an end, and not for a page. */
const MOST_MS = 5_000

const isTest = (call: ts.CallExpression): boolean => /^test(?:\.(?:only|fixme|fail))?$/.test(call.expression.getText()) && call.arguments.length > 1

export function measuresOfTests(file: string, text: string): Measured[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const found: Measured[] = []
  const limitsIn = (body: ts.Node): string[] => {
    const limits: string[] = []
    const look = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && /^toBeLessThan(?:OrEqual)?$/.test(node.expression.name.text)) {
        const [limit] = node.arguments
        const expected = node.expression.expression
        const value = ts.isCallExpression(expected) ? expected.arguments[0]?.getText() : undefined
        const most = limit && ts.isNumericLiteral(limit) ? Number(limit.text) : NaN
        if (value && OF_A_CLOCK.test(value) && most >= 200 && most <= MOST_MS) limits.push(`${value} < ${most}`)
      }
      ts.forEachChild(node, look)
    }
    look(body)
    return limits
  }
  const visit = (node: ts.Node, around: boolean): void => {
    let tagged = around
    if (ts.isCallExpression(node) && /^test\b/.test(node.expression.getText()) && node.arguments.length > 1) {
      tagged ||= node.arguments.slice(0, -1).some((argument) => /@speed\b/.test(argument.getText()))
      if (isTest(node)) {
        const measures = limitsIn(node.arguments.at(-1)!)
        const [name] = node.arguments
        if (measures.length > 0) found.push({ name: name!.getText(), measures, tagged, hasOptions: node.arguments.length > 2, after: name!.getEnd() })
        return
      }
    }
    ts.forEachChild(node, (child) => visit(child, tagged))
  }
  visit(source, false)
  return found
}
