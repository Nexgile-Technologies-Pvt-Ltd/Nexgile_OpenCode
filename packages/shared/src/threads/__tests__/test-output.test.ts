/** CWK-2: the numbers of a run's step "Tests" come from what the test runners wrote. The outputs are as each runner prints them. */
import { describe, expect, test } from 'bun:test'
import { countNewTests, isDocumentPath, isTestCommand, readTestOutput } from '../test-output.ts'

const n = (passed: number, failed = 0, skipped = 0) => ({ passed, failed, skipped, total: passed + failed + skipped })

describe('the summary of a test runner', () => {
  const outputs: Array<[string, string, ReturnType<typeof n>]> = [
    ['Vitest', ' ❯ src/cart.test.ts (22 tests | 8 failed) 12ms\n\n Test Files  1 failed | 2 passed (3)\n      Tests  8 failed | 14 passed (22)\n   Start at  10:12:01\n   Duration  412ms\n', n(14, 8)],
    ['Vitest with skipped ones', ' Test Files  3 passed (3)\n      Tests  21 passed | 1 skipped | 2 todo (24)\n', n(21, 0, 3)],
    ['Vitest in colors', '\u001b[2m      Tests \u001b[22m \u001b[1m\u001b[32m22 passed\u001b[39m\u001b[22m\u001b[90m (22)\u001b[39m\n', n(22)],
    ['Jest', 'Test Suites: 1 failed, 1 passed, 2 total\nTests:       1 failed, 2 skipped, 19 passed, 22 total\nSnapshots:   0 total\nTime:        1.2 s\n', n(19, 1, 2)],
    ['Bun', 'src/a.test.ts:\n(fail) adds [0.12ms]\n\n 14 pass\n 2 skip\n 8 fail\n 40 expect() calls\nRan 24 tests across 3 files. [12.00ms]\n', n(14, 8, 2)],
    ['Bun with snapshots', '\n 22 pass\n 0 fail\n 1 snapshots, 40 expect() calls\nRan 22 tests across 3 files. [12.00ms]\n', n(22)],
    ['node:test', 'ℹ tests 22\nℹ suites 3\nℹ pass 14\nℹ fail 7\nℹ cancelled 1\nℹ skipped 0\nℹ todo 0\nℹ duration_ms 65.2\n', n(14, 8)],
    ['TAP', '1..22\n# tests 22\n# suites 0\n# pass 21\n# fail 0\n# cancelled 0\n# skipped 1\n# todo 0\n# duration_ms 65.2\n', n(21, 0, 1)],
    ['Mocha', '\n  Cart\n    ✓ adds\n\n  14 passing (2s)\n  1 pending\n  8 failing\n\n  1) Cart\n', n(14, 8, 1)],
    ['Mocha, all pass', '\n  22 passing (31ms)\n\n', n(22)],
    ['Playwright', 'Running 20 tests using 4 workers\n\n  2 failed\n    [chromium] › cart.spec.ts:3:1 › adds ─────\n    [chromium] › cart.spec.ts:9:1 › removes ─────\n  1 flaky\n    [chromium] › pay.spec.ts:3:1 › pays ─────\n  3 skipped\n  14 passed (12.3s)\n', n(15, 2, 3)],
    ['Playwright, none passed', 'Running 1 test using 1 worker\n\n  1 failed\n    [chromium] › cart.spec.ts:3:1 › adds ─────\n', n(0, 1)],
    ['pytest', '=========================== short test summary info ============================\nFAILED tests/test_cart.py::test_adds - assert 1 == 2\n=================== 1 failed, 21 passed, 2 skipped, 3 warnings in 0.12s ===================\n', n(21, 1, 2)],
    ['pytest -q', '......................                                                   [100%]\n22 passed in 0.12s\n', n(22)],
    ['pytest with an error while it collects', '=========================== 1 error in 0.08s ===========================\n', n(0, 1)],
    ['pytest for an hour', '================= 22 passed in 4102.33s (1:08:22) =================\n', n(22)],
    ['unittest', '.......\n----------------------------------------------------------------------\nRan 22 tests in 0.004s\n\nFAILED (failures=2, errors=1, skipped=3)\n', n(16, 3, 3)],
    ['unittest, all pass', 'Ran 22 tests in 0.004s\n\nOK\n', n(22)],
    ['Cargo, several crates', 'test result: ok. 14 passed; 0 failed; 1 ignored; 0 measured; 0 filtered out; finished in 0.00s\n\nrunning 7 tests\ntest result: FAILED. 5 passed; 2 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s\n', n(19, 2, 1)],
    ['cargo nextest', '     Summary [   0.123s] 22 tests run: 14 passed, 8 failed, 1 skipped\n', n(14, 8, 1)],
    ['.NET', 'Failed!  - Failed:     8, Passed:    14, Skipped:     0, Total:    22, Duration: 41 ms - Shop.Tests.dll (net9.0)\n', n(14, 8)],
    ['.NET, two projects', 'Passed!  - Failed:     0, Passed:    14, Skipped:     1, Total:    15, Duration: 41 ms - A.dll (net9.0)\nPassed!  - Failed:     0, Passed:     7, Skipped:     0, Total:     7, Duration: 9 ms - B.dll (net9.0)\n', n(21, 0, 1)],
    ['.NET, the longer form', 'Total tests: 22\n     Passed: 14\n     Failed: 7\n    Skipped: 1\n Total time: 1.0 Seconds\n', n(14, 7, 1)],
    ['Maven', '[INFO] Tests run: 12, Failures: 0, Errors: 0, Skipped: 0, Time elapsed: 0.1 s -- in shop.CartTest\n[INFO] \n[INFO] Results:\n[INFO] \n[ERROR] Tests run: 22, Failures: 1, Errors: 1, Skipped: 2\n[INFO] \n', n(18, 2, 2)],
    ['Gradle', '22 tests completed, 8 failed, 1 skipped\n\n> Task :test FAILED\n', n(13, 8, 1)],
    ['PHPUnit', 'OK (22 tests, 40 assertions)\n', n(22)],
    ['PHPUnit with failures', 'FAILURES!\nTests: 22, Assertions: 40, Failures: 7, Errors: 1, Skipped: 1.\n', n(13, 8, 1)],
    ['Pest', '  Tests:    8 failed, 14 passed (40 assertions)\n  Duration: 0.12s\n', n(14, 8)],
    ['RSpec', 'Finished in 0.1 seconds (files took 0.2 seconds to load)\n22 examples, 8 failures, 1 pending\n', n(13, 8, 1)],
    ['Minitest', '22 runs, 40 assertions, 7 failures, 1 errors, 1 skips\n', n(13, 8, 1)],
    ['ExUnit', 'Finished in 0.1 seconds (0.00s async, 0.1s sync)\n3 doctests, 22 tests, 8 failures, 1 skipped\n', n(16, 8, 1)],
    ['Swift', "Test Suite 'CartTests' passed.\n\t Executed 12 tests, with 0 failures (0 unexpected) in 0.1 (0.1) seconds\nTest Suite 'All tests' failed.\n\t Executed 22 tests, with 1 test skipped and 8 failures (0 unexpected) in 0.2 (0.2) seconds\n", n(13, 8, 1)],
    ['CTest', '64% tests passed, 8 tests failed out of 22\n', n(14, 8)],
    ['Flutter', '00:01 +3: adds\n00:02 +14 ~1 -8: Some tests failed.\n', n(14, 8, 1)],
    ['Deno', 'FAILED | 14 passed (3 steps) | 8 failed | 1 ignored (12ms)\n', n(14, 8, 1)],
    ['go test -v', '=== RUN   TestAdds\n--- PASS: TestAdds (0.00s)\n=== RUN   TestPays\n=== RUN   TestPays/card\n--- FAIL: TestPays (0.00s)\n    --- FAIL: TestPays/card (0.00s)\n--- SKIP: TestSlow (0.00s)\nFAIL\nFAIL\texample.com/shop\t0.012s\n', n(1, 1, 1)],
    ['packages of a repository, one after another', '@shop/web:test:  Test Files  1 passed (1)\n@shop/web:test:       Tests  14 passed (14)\n@shop/api:test:       Tests  1 failed | 7 passed (8)\n', n(21, 1)],
    ['the same with pnpm -r and Windows line ends', 'packages/web test:       Tests  14 passed (14)\r\npackages/api test:       Tests  8 passed (8)\r\n', n(22)],
  ]
  for (const [name, output, expected] of outputs) test(name, () => expect(readTestOutput(output)).toEqual(expected))

  test('nothing where no runner wrote a summary', () => {
    for (const output of ['', 'BUILD SUCCESSFUL in 3s\n', 'All 22 tests pass now.\n', 'I ran 22 tests and 22 passed', 'ok  \texample.com/shop\t0.012s\n', 'error TS2322: Type is not assignable\n', 'no tests ran in 0.01s\n', 'Tests: some passed\n', '0 passing (1ms)\n']) expect([output, readTestOutput(output)]).toEqual([output, undefined])
  })
})

describe('the same tests more than once in a command', () => {
  const node = (pass: number, fail = 0) => `# tests ${pass + fail}\n# suites 0\n# pass ${pass}\n# fail ${fail}\n# cancelled 0\n# skipped 0\n# todo 0\n`
  const bun = (pass: number, fail = 0, skip = 0) => ` ${pass} pass\n${skip ? ` ${skip} skip\n` : ''} ${fail} fail\n 9 expect() calls\nRan ${pass + fail + skip} tests across 2 files. [80.00ms]\n`
  const eight = { passed: 8, failed: 0, skipped: 0, total: 8 }

  test('count once, whichever runner or however often', () => {
    for (const command of [
      'node --check a.mjs && node --test a.test.mjs b.test.mjs 2>&1; echo "--- $?"; bun test b.test.mjs a.test.mjs 2>&1; echo "--- $?"',
      'cd shop && node --test; bun test', '(node --experimental-strip-types --test a.test.ts) && (bun test --bail a.test.ts > out.txt)',
      'npx vitest run a.test.ts && npx jest a.test.ts', 'TZ=UTC npm test && TZ=Asia/Tokyo npm test',
    ]) expect({ command, ...readTestOutput(node(8) + bun(8), command) }).toEqual({ command, ...eight })
    for (const command of ['cd shop && for i in 1 2 3; do bun test a.test.ts; done', 'for i in 1 2 3; do\n  bun test a.test.ts || break\ndone']) {
      expect(readTestOutput(bun(8) + bun(8) + bun(8), command)).toEqual(eight)
    }
  })

  test('one that failed in either has failed, and the longer run has the number', () => {
    expect(readTestOutput(bun(9, 1) + node(8), 'bun test; node --test')).toEqual({ passed: 9, failed: 1, skipped: 0, total: 10 })
    expect(readTestOutput(bun(7, 0, 1) + node(6, 2), 'bun test a.test.js; node --test a.test.js')).toEqual({ passed: 5, failed: 2, skipped: 1, total: 8 })
    expect(readTestOutput(bun(0, 0, 8) + node(0, 8), 'bun test a.test.js; node --test a.test.js')).toEqual({ passed: 0, failed: 8, skipped: 0, total: 8 })
  })

  test('others are added: other files, other folders, other scripts, or several packages in one', () => {
    for (const command of [
      'node --test a.test.mjs; bun test b.test.mjs', 'cd api && bun test && cd ../web && bun test', 'npm test && npm run test:e2e', 'npm test -w a', 'npx vitest run && npx jest',
      'for f in a b; do bun test $f; done', 'for f in a b\ndo\n  (cd $f && bun test)\ndone', '', 'make',
    ]) expect({ command, ...readTestOutput(node(8) + bun(8), command) }).toEqual({ command, passed: 16, failed: 0, skipped: 0, total: 16 })
  })
})

describe('a command that runs tests', () => {
  test('of the usual runners, with what stands before and after it', () => {
    for (const command of [
      'npm test', 'npm t', 'npm run test', 'npm run test:unit -- --run', 'npm --prefix web test', 'pnpm -r test', 'pnpm --filter web test', 'yarn test', 'yarn workspace web test', 'bun test ./src', 'bun run test', 'bun run web:test', 'npm run ci',
      'npx vitest run', 'bunx jest --ci', 'npx playwright test cart.spec.ts', 'node --test', 'node --import tsx --test src', 'deno test -A',
      'pytest -q', 'python -m pytest tests', 'python3 -m unittest', 'uv run pytest', 'poetry run pytest', 'tox -e py312', 'python manage.py test',
      'go test ./...', 'cargo test', 'cargo +nightly nextest run', 'dotnet test Shop.sln', 'mvn -q verify', './mvnw test', './gradlew test', 'gradle :app:testDebugUnitTest', 'gradlew.bat check',
      'vendor/bin/phpunit', './vendor/bin/pest', 'php artisan test', 'composer test', 'bundle exec rspec', 'bin/rails test', 'rake spec', 'mix test', 'swift test', 'flutter test', 'ctest --output-on-failure', 'make test', 'make -j4 check', 'bazel test //...',
      'cd web && npm test', 'CI=1 npm test', 'CI=true FORCE_COLOR=0 npx vitest run 2>&1 | tail -20', 'npm ci && npm test', 'timeout 300 npm test', '(cd web; npm test)', 'npm install\nnpm test',
    ]) expect([command, isTestCommand(command)]).toEqual([command, true])
  })

  test('not one that only reads, writes or installs, whatever words are in it', () => {
    for (const command of [
      'cat test/cart.test.ts', 'grep -rn "npm test" .', 'git commit -m "npm test passes"', 'ls tests', 'echo "22 passed"', 'npm install', 'npm ci', 'npm run build', 'npm run dev', 'rm -rf test-results', 'mkdir tests', 'sed -n 1,20p jest.config.js', 'cat log.txt | grep vitest',
      'git push', 'node server.js', 'tsc --noEmit', 'npm run lint', 'find . -name "*.test.ts"', 'bun add vitest', '', 'python app.py', 'go build ./...', 'cargo build',
    ]) expect([command, isTestCommand(command)]).toEqual([command, false])
  })
})

describe('tests that a change adds', () => {
  const file = (path: string, lines: string[]) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,3 +1,9 @@\n${lines.join('\n')}`
  test('new cases in files of tests, less those that went; words in other files do not count', () => {
    expect(countNewTests([
      file('src/cart.test.ts', ["+  test('adds', () => {", '+    expect(1).toBe(1)', "+  it.each([1, 2])('adds %d', n => {", "-  test('old', () => {", "   test('kept', () => {", '+  // test(it) again', "+  it.skipIf(!ci)('slow', () => {"]),
      file('src/cart.ts', ["+  test('not a test', () => {"]),
      file('tests/test_cart.py', ['+def test_adds():', '+async def test_pays():', '+def helper():']),
      file('cart_test.go', ['+func TestAdds(t *testing.T) {', '+func helper() {']),
      file('src/test/java/shop/CartTest.java', ['+  @Test', '+  void adds() {']),
      file('Shop.Tests/CartTests.cs', ['+    [Fact]', '+    [Theory]']),
      file('spec/cart_spec.rb', ['+  it "adds" do']),
    ].join('\n'))).toBe(2 + 2 + 1 + 1 + 2 + 1)
  })
  test('0 when a change takes away more than it adds, and for no change', () => {
    expect(countNewTests(file('a.test.ts', ["-  test('a', () => {", "-  test('b', () => {", "+  test('c', () => {"]))).toBe(0)
    expect(countNewTests('')).toBe(0)
  })
  test('a document or a picture is nothing that a test depends on; a list of packages is', () => {
    for (const path of ['README.md', 'docs/a/b.mdx', 'LICENSE', 'CHANGELOG', 'public/logo.svg']) expect([path, isDocumentPath(path)]).toEqual([path, true])
    for (const path of ['src/a.ts', 'requirements.txt', 'CMakeLists.txt', 'package.json', 'docs/build.js', 'mdx.ts']) expect([path, isDocumentPath(path)]).toEqual([path, false])
  })
})
