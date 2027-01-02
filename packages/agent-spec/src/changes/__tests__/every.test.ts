/** Every small change of two packages that use every field: nothing is overlooked, and every key of the list can really come. */
import { expect, test } from 'bun:test'
import { CHANGE_KEYS, describeChanges } from '../index.ts'
import { everyChange, largerChanges } from './every-change/index.ts'

test('every field has its key: nothing changes without a word, and every key comes', () => {
  const met = new Set<string>()
  const silent = new Set<string>()
  let count = 0
  for (const { what, before, after } of [...everyChange(), ...largerChanges()]) {
    count++
    const { changes } = describeChanges(before, after)
    if (changes.length === 0) silent.add(what.replace(/^.*: /, '').replace(/^.*?([a-z_]+)(\.\d+)? /, '$1 '))
    for (const change of [...changes, ...describeChanges(after, before).changes]) met.add(`${change.key} ${change.kind}`)
  }
  expect(count).toBeGreaterThan(5_000)
  // written out or left out, both mean the same; and lists without an order
  expect([...silent].sort()).toEqual([
    'across turned', 'actions turned', 'after gone', 'after turned', 'agents_may gone', 'agents_may turned', 'also turned', 'approvals gone', 'asks_back gone', 'avoid turned', 'bases turned', 'checks gone', 'commands gone', 'critical gone', 'data turned', 'days_off turned', 'depends_on turned', 'disk_mb gone', 'enum turned',
    'errors gone', 'errors turned', 'examples turned', 'facts turned', 'fits gone', 'for gone', 'helpers turned', 'hide turned', 'high gone', 'ignore_changes gone', 'judges turned', 'keep gone', 'kept turned', 'kinds turned', 'knows turned', 'last gone', 'limit turned', 'maven turned',
      'memory_mb gone', 'model gone', 'model_labels turned', 'never_by turned', 'npm turned', 'nullable gone', 'of turned', 'older gone', 'on_failure gone', 'output turned', 'pause gone', 'people turned', 'personal gone', 'processors gone', 'pypi turned', 'questions turned', 'real_work turned', 'required gone', 'required turned',
    'rounds gone', 'rows turned', 'same_letter gone', 'sees turned', 'sites turned', 'state gone', 'steps with after', 'steps with retry', 'systems turned', 'templates turned', 'thanks gone', 'then gone', 'timeout gone', 'tools turned', 'topics turned', 'tries gone', 'triggers turned', 'types turned', 'use gone', 'value_words turned',
    'values turned', 'votes gone', 'week gone', 'week turned', 'when_missed gone', 'where turned', 'without_gain gone',
  ])
  expect([...met].sort()).toEqual(CHANGE_KEYS.flatMap(({ key, kinds }) => kinds.map((kind) => `${key} ${kind}`)).sort())
  // thousands of packages are compared twice: 80 seconds alone, and more beside other tests. How long it takes is not what is tested here
}, 300_000)
