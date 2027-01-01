import { expect, test } from 'bun:test'
import { lastError } from '../last-error.ts'

const trace = (...lines: string[]): string => ['Traceback (most recent call last):', '  File "/opt/nexgile/inside.py", line 9, in <module>', '    main()', ...lines, ''].join('\n')

test.each([
  ['the innermost place and the kind count', trace('  File "/opt/nexgile/outside.py", line 31, in read', "ValueError: 'Jane Doe' is no number"), { error: 'ValueError', at: 'outside.py:31' }],
  ['of several, the last one', `${trace("KeyError: 'salary'")}\nDuring handling of the above exception, another exception occurred:\n\n${trace('http.client.BadStatusLine: Jane')}`, { error: 'http.client.BadStatusLine', at: 'inside.py:9' }],
  ['a kind without words', trace('KeyboardInterrupt'), { error: 'KeyboardInterrupt', at: 'inside.py:9' }],
  ['a program that says something else says nothing here', '[7:7:ERROR:page.cc(12)] https://example.com/?token=abc did not load', { error: 'unknown' }],
  ['a line that only looks like a kind is none', trace('Jane Doe earns 84,000'), { error: 'unknown', at: 'inside.py:9' }],
  ['cut off in the middle', 'Traceback (most recent call last):\n  File "/opt/nexg', { error: 'unknown' }],
])('%s', (_, errors, expected) => expect(lastError(errors)).toEqual({ ...expected, characters: errors.length }))
