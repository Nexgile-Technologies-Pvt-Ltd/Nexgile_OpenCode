import { describe, expect, test } from 'bun:test'
import type { PackageEcosystem } from '../../lock-packages/types.ts'
import { canMeet, compareVersionsIn, firstGood, isInRange, isWeak, readPackageQuestion, readVersionRange, type VersionSpan, type WeakVersions, weakSpans } from '../index.ts'
import orders from './orders.json' with { type: 'json' }

describe('the order of versions', () => {
  // Each line was answered by the system's own program: semver of npm, golang.org/x/mod, NuGet.Versioning, packaging, maven-artifact 3.9, Gem::Version, Composer\Semver
  for (const [ecosystem, pairs] of Object.entries(orders)) {
    test(`${ecosystem}: as its own program says`, () => {
      const signs = pairs.map((line) => {
        const [a, , b] = line.split(' ') as [string, string, string]
        const order = compareVersionsIn(ecosystem as PackageEcosystem, a, b)
        const back = compareVersionsIn(ecosystem as PackageEcosystem, b, a)
        return `${a} ${order === null || back === null || Math.sign(order) + Math.sign(back) !== 0 ? '?' : order < 0 ? '<' : order > 0 ? '>' : '='} ${b}`
      })
      expect(signs).toEqual(pairs)
    })
  }
  test('Debian, as dpkg --compare-versions says', () => {
    const order = (a: string, b: string) => Math.sign(compareVersionsIn('Debian', a, b)!)
    expect([order('1.0~rc1-1', '1.0-1'), order('1:0.9', '2.0'), order('1.2.3-4', '1.2.3-4+deb12u1'), order('1.2a', '1.2.1'), order('2.0-1', '2.0-1'), order('1.0-10', '1.0-9')]).toEqual([-1, 1, -1, -1, 0, 1])
  })
  test('what is no version is not compared', () => {
    expect([compareVersionsIn('npm', 'git+https://x#1', '1.0.0'), compareVersionsIn('Packagist', 'dev-main', '1.0'), compareVersionsIn('PyPI', '1.0', 'a'), compareVersionsIn('Maven', '${v}', '1'), compareVersionsIn('npm', '1.0.0', '1'.repeat(300))]).toEqual([null, null, null, null, null])
  })
})

describe('the question', () => {
  const span = ({ from, to, line }: VersionSpan): string => (from && from === to ? `=${from.version}` : [from ? `${from.isIn ? '>=' : '>'}${from.version}` : '', to ? `${to.isIn ? '<=' : '<'}${to.version}` : '', line ? `${line.join('.')}.*` : ''].filter(Boolean).join(' '))
  const brief = (text: string): string => {
    const read = readPackageQuestion(text)
    if ('problem' in read) return `? ${read.problem}`
    if (read.kind === 'advisory') return read.id
    const range = read.range === null ? 'all' : [read.range.any.map(span).join(' | '), ...(read.range.except.length > 0 ? [`not ${read.range.except.map(span).join(' | ')}`] : [])].filter(Boolean).join(' ')
    return `${read.ecosystem ?? '-'} ${read.name}: ${range}`
  }
  test.each([
    ['left-stream before 2.4.1', '- left-stream: <2.4.1'],
    ['left-stream', '- left-stream: all'],
    ['  left-stream   2.4.0 ', '- left-stream: =2.4.0'],
    ['left-stream@2.4.0', '- left-stream: =2.4.0'],
    ['@acme/ui@^1.2.3', '- @acme/ui: >=1.2.3 1.*'],
    ['@acme/ui ^0.2.3', '- @acme/ui: >=0.2.3 0.2.*'],
    ['left-stream 2.4.0, 2.4.1 or 2.5.0', '- left-stream: =2.4.0 | =2.4.1 | =2.5.0'],
    ['left-stream 2.4.0 and 2.4.1', '- left-stream: =2.4.0 | =2.4.1'],
    ['left-stream version 2.4.0', '- left-stream: =2.4.0'],
    ['log4j-core before 2.17.1 except 2.12.4', '- log4j-core: <2.17.1 not =2.12.4'],
    ['log4j-core before 2.17.1 except 2.12.4 and 2.3.2', '- log4j-core: <2.17.1 not =2.12.4 | =2.3.2'],
    ['org.apache.logging.log4j:log4j-core >=2.0, <2.17.1', '- org.apache.logging.log4j:log4j-core: >=2.0 <2.17.1'],
    ['maven:org.apache.logging.log4j:log4j-core [2.0,2.17.1)', 'Maven org.apache.logging.log4j:log4j-core: >=2.0 <2.17.1'],
    ['a:b (,1.5]', '- a:b: <=1.5'],
    ['npm:left-stream from 2.0 before 2.4.1', 'npm left-stream: >=2.0 <2.4.1'],
    ['npm left-stream from 2.0 to 2.4', 'npm left-stream: >=2.0 <=2.4'],
    ['PyPI: requests between 2.0 and 2.25.1', 'PyPI requests: >=2.0 <=2.25.1'],
    ['requests 2.0 - 2.25.1', '- requests: >=2.0 <=2.25.1'],
    ['requests up to 2.25.1', '- requests: <=2.25.1'],
    ['requests after 2.25', '- requests: >2.25'],
    ['requests since 2.25', '- requests: >=2.25'],
    ['requests ~=2.25.1', '- requests: >=2.25.1 2.25.*'],
    ['rails ~> 7.0', '- rails: >=7.0 7.*'],
    ['left-stream ~1.2.3', '- left-stream: >=1.2.3 1.2.*'],
    ['left-stream 2.x', '- left-stream: 2.*'],
    ['left-stream 2.4.*', '- left-stream: 2.4.*'],
    ['left-stream >=1.0 <2.0 || >=3.0 <3.1 || 4.0.0', '- left-stream: >=1.0 <2.0 | >=3.0 <3.1 | =4.0.0'],
    ['left-stream < 2.4.1, != 2.3.9', '- left-stream: <2.4.1 not =2.3.9'],
    ['left-stream not 2.4.0', '- left-stream: not =2.4.0'],
    ['golang.org/x/text before v0.3.8', '- golang.org/x/text: <v0.3.8'],
    ['go:golang.org/x/text < 0.3.8', 'Go golang.org/x/text: <0.3.8'],
    ['pkg:npm/%40acme/ui@1.0.0', 'npm @acme/ui: =1.0.0'],
    ['pkg:maven/org.apache.logging.log4j/log4j-core@2.14.1?type=jar', 'Maven org.apache.logging.log4j:log4j-core: =2.14.1'],
    ['pkg:golang/golang.org/x/text', 'Go golang.org/x/text: all'],
    ['node before 2', '- node: <2'],
    ['gem rack before 2.2.3', 'RubyGems rack: <2.2.3'],
    ['left-stream all versions', '- left-stream: all'],
    ['left-stream *', '- left-stream: all'],
    ['GHSA-7RJR-3Q55-vv33', 'GHSA-7rjr-3q55-vv33'],
    ['cve-2021-44228', 'CVE-2021-44228'],
    ['MAL-2026-1234', 'MAL-2026-1234'],
    ['GO-2022-1059', 'GO-2022-1059'],
    ['https://github.com/advisories/GHSA-7rjr-3q55-vv33', 'GHSA-7rjr-3q55-vv33'],
    ['https://nvd.nist.gov/vuln/detail/CVE-2021-44228?x=1', 'CVE-2021-44228'],
    ['', '? empty'],
    ['before 2.4.1', '? name'],
    ['npm:before 2.4.1', 'npm before: =2.4.1'],
    ['2.4.1', '? name'],
    ['left-stream sometime last week', '? range'],
    ['left-stream before', '? range'],
    ['left-stream before soon', '? range'],
    ['pkg:unknown/x', '? name'],
    ['<script>', '? name'],
    ['left-stream except', '? range'],
  ])('%s', (text, expected) => {
    expect(brief(text)).toBe(expected)
  })
  test('a long text and a clever one take no time', () => {
    const at = performance.now()
    for (const text of ['a '.repeat(240), `a ${'1.0 - '.repeat(80)}`, `a ${'['.repeat(480)}`, `a ${'>=1 '.repeat(120)}`, 'a'.repeat(499), `${'a:'.repeat(240)}`]) brief(text)
    expect(performance.now() - at).toBeLessThan(200)
  })
})

describe('inside of a range', () => {
  const inside = (ecosystem: PackageEcosystem, question: string, ...versions: string[]) => {
    const read = readPackageQuestion(`p ${question}`)
    if (!('kind' in read) || read.kind !== 'package') throw new Error(question)
    return versions.filter((version) => isInRange(ecosystem, version, read.range!) === true)
  }
  test('bounds, lines and exceptions', () => {
    expect(inside('npm', 'before 2.4.1', '2.4.0', '2.4.1', '2.4.1-rc.1', '1.0.0', '10.0.0')).toEqual(['2.4.0', '2.4.1-rc.1', '1.0.0'])
    expect(inside('Maven', 'before 2.17.1 except 2.12.4', '2.12.3', '2.12.4', '2.17.0', '2.17.1')).toEqual(['2.12.3', '2.17.0'])
    expect(inside('npm', '^1.4', '1.3.9', '1.4.0', '1.99.0', '2.0.0-rc.1', '2.0.0')).toEqual(['1.4.0', '1.99.0'])
    expect(inside('PyPI', '2.x', '2', '2.0.1', '2.10rc1', '20.1', '1.9')).toEqual(['2', '2.0.1', '2.10rc1'])
    expect(inside('npm', 'not 1.0.0', '1.0.0', '1.0.1')).toEqual(['1.0.1'])
    expect(inside('npm', '2.4', '2.4.0', '2.4.1')).toEqual(['2.4.0'])
  })
  test('an address or a branch cannot be compared, and is not called safe', () => {
    const before = { any: [{ to: { version: '2.0.0', isIn: false } }], except: [] }
    expect([isInRange('npm', 'git+https://git.example.test/x#1', before), isInRange('npm', 'git+https://git.example.test/x#1', { any: [], except: [] }), isInRange('Packagist', 'dev-main', before)]).toEqual([null, true, null])
  })
})

describe('inside of a weakness', () => {
  const events = (...list: Array<Record<string, string>>) => ({ versions: [], ranges: [list] })
  test('the examples of the format', () => {
    const weak = events({ introduced: '1.0.0' }, { fixed: '1.0.2' }, { introduced: '3.0.0' }, { fixed: '3.2.5' })
    expect(['0.9.0', '1.0.0', '1.0.1', '1.0.2', '2.0.0', '3.0.0-rc.1', '3.2.4', '3.2.5'].filter((v) => isWeak('npm', v, weak))).toEqual(['1.0.0', '1.0.1', '3.2.4'])
    expect([isWeak('npm', '99.0.0', events({ introduced: '0' })), isWeak('npm', '0.0.0-a', events({ introduced: '0' }, { fixed: '1.0.0' }))]).toEqual([true, true])
    expect(['2.0.0', '2.0.1'].filter((v) => isWeak('npm', v, events({ introduced: '0' }, { last_affected: '2.0.0' })))).toEqual(['2.0.0'])
    expect(['1.0.0', '2.0.0'].filter((v) => isWeak('npm', v, events({ introduced: '0' }, { limit: '2.0.0' })))).toEqual(['1.0.0'])
  })
  test('events in another order, and two at the same version', () => {
    expect(['1.1.0', '1.2.0', '1.3.0'].filter((v) => isWeak('npm', v, events({ fixed: '1.3.0' }, { introduced: '1.2.0' }, { fixed: '1.2.0' }, { introduced: '0' })))).toEqual(['1.1.0', '1.2.0'])
  })
  test('a list of versions counts beside the ranges, also when it is written differently', () => {
    const weak = { versions: ['2.0', '2.1.dev3'], ranges: [[{ introduced: '3.0' }]] }
    expect(['2.0', '2.0.0', '2.1.dev3', '2.1', '3.0.1'].filter((v) => isWeak('PyPI', v, weak))).toEqual(['2.0', '2.0.0', '2.1.dev3', '3.0.1'])
  })
  test('what cannot be compared is not called safe', () => {
    expect([isWeak('npm', 'git+https://x.test/a#1', events({ introduced: '0' }, { fixed: '1.0.0' })), isWeak('npm', '1.0.0', events({ introduced: '0' }, { fixed: 'soon' })), isWeak('npm', 'dev', { versions: ['1.0.0'], ranges: [] })]).toEqual([null, null, null])
  })
  test('the first good version is not weak in another way', () => {
    const a = events({ introduced: '0' }, { fixed: '1.2.0' })
    const b = events({ introduced: '1.1.0' }, { fixed: '1.3.1' })
    expect([firstGood('npm', '1.0.0', [a]), firstGood('npm', '1.0.0', [a, b]), firstGood('npm', '1.3.0', [a, b]), firstGood('npm', '1.0.0', [events({ introduced: '0' })]), firstGood('npm', '2.0.0', [a, b])]).toEqual(['1.2.0', '1.3.1', '1.3.1', null, null])
  })
})

describe('what is asked for, where nothing says which version is there', () => {
  const weak: WeakVersions = { versions: ['3.1.0'], ranges: [[{ introduced: '0' }, { fixed: '1.2.0' }, { introduced: '2.0.0' }, { last_affected: '2.4.0' }]] }
  const can = (ecosystem: PackageEcosystem, asks: string) => canMeet(ecosystem, readVersionRange(asks)?.any ?? [], weakSpans(ecosystem, weak))
  test('only what cannot be is left out', () => {
    expect(['^1.0.0', '^1.2.0', '~1.2.0', '^2.3.0', '>=2.4.1 <3', '2.4.0', '2.4.1', '^3.0.0', '^4.0.0', '>=0.1', '*', '1.1.9', '<1.3', '3.1.0', '3.1.1', 'latest'].map((asks) => `${asks} ${can('npm', asks)}`)).toEqual([
      '^1.0.0 true', '^1.2.0 false', '~1.2.0 false', '^2.3.0 true', '>=2.4.1 <3 false', '2.4.0 true', '2.4.1 false', '^3.0.0 true', '^4.0.0 false', '>=0.1 true', '* true', '1.1.9 true', '<1.3 true', '3.1.0 true', '3.1.1 false', 'latest true',
    ])
    expect([can('PyPI', '>=1.2,<2'), can('PyPI', '~=2.1'), can('RubyGems', '~> 2.3'), can('RubyGems', '~> 2.4.1')]).toEqual([false, true, true, false])
  })
  test('the stretches of a weakness', () => {
    expect(weakSpans('npm', weak)).toEqual([{ to: { version: '1.2.0', isIn: false } }, { from: { version: '2.0.0', isIn: true }, to: { version: '2.4.0', isIn: true } }, { from: { version: '3.1.0', isIn: true }, to: { version: '3.1.0', isIn: true } }])
    expect(weakSpans('npm', { versions: [], ranges: [[{ introduced: '0' }]] })).toEqual([{}])
  })
})
