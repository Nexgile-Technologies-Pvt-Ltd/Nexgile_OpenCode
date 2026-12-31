/**
 * PRQ-8: 30 made-up logs of failed jobs, five in each of six kinds of tools, written as the tools and the hosts' runners write them:
 * a lot that went well around them, errors that a test wanted to see, colours, times and groups. `reason` is what a person would look for.
 */
export interface MadeUpLog {
  tool: 'javascript tests' | 'pytest' | 'go' | 'maven and gradle' | 'dotnet' | 'builds'
  name: string
  log: string
  /** Each of these stands in what an agent gets, or the reason was not found. */
  reason: readonly string[]
}

const many = (n: number, line: (i: number) => string): string => Array.from({ length: n }, (_, i) => line(i)).join('\n')
const RED = '\u001b[31m'
const GREEN = '\u001b[32m'
const DIM = '\u001b[2m'
const OFF = '\u001b[0m'

const gitlabHead = (image: string) => `${'\u001b[0KRunning with gitlab-runner 18.6.2 (a1b2c3d4)\u001b[0;m'}
section_start:1767139200:prepare_executor\r\u001b[0K\u001b[0K\u001b[36;1mPreparing the "docker" executor\u001b[0;m\u001b[0;m
Using Docker executor with image ${image} ...
section_end:1767139204:prepare_executor\r\u001b[0Ksection_start:1767139204:get_sources\r\u001b[0K\u001b[0K\u001b[36;1mGetting source from Git repository\u001b[0;m\u001b[0;m
Fetching changes with git depth set to 20...
section_end:1767139206:get_sources\r\u001b[0Ksection_start:1767139206:step_script\r\u001b[0K\u001b[0K\u001b[36;1mExecuting "step_script" stage of the job script\u001b[0;m\u001b[0;m`
const gitlabTail = (code = 1) => `section_end:1767139300:step_script\r\u001b[0Ksection_start:1767139300:cleanup_file_variables\r\u001b[0K\u001b[0K\u001b[36;1mCleaning up project directory and file based variables\u001b[0;m\u001b[0;m
section_end:1767139301:cleanup_file_variables\r\u001b[0K\u001b[31;1mERROR: Job failed: exit code ${code}
\u001b[0;m`
const gitlab = (image: string, body: string, code = 1) => `${gitlabHead(image)}\n${body}\n${gitlabTail(code)}`

const azure = (body: string) => {
  const text = `##[section]Starting: Test
==============================================================================
Task         : Command line
Description  : Run a command line script
==============================================================================
Generating script.
##[command]/usr/bin/bash --noprofile --norc /home/vsts/work/_temp/run.sh
${body}
##[error]Bash exited with code '1'.
##[section]Finishing: Test`
  return text.split('\n').map((line, i) => `2026-12-30T10:${String(Math.floor(i / 60) % 60).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.1234567Z ${line}`).join('\r\n')
}

const bitbucket = (body: string) => `+ umask 000
+ GIT_LFS_SKIP_SMUDGE=1 retry 6 git clone --branch="change" --depth 50 https://x-token-auth:$REPOSITORY_OAUTH_ACCESS_TOKEN@bitbucket.org/$BITBUCKET_REPO_FULL_NAME.git $BUILD_DIR
Cloning into '/opt/atlassian/pipelines/agent/build'...
${body}`

const npmInstall = `added 1284 packages, and audited 1285 packages in 21s
found 0 vulnerabilities`
const vitestFine = (n: number) => many(n, (i) => ` ${GREEN}✓${OFF} src/part-${i % 90}/file-${i}.test.ts ${DIM}(${(i % 12) + 1} tests)${OFF} ${i % 400}ms`)
const jestFine = (n: number) => many(n, (i) => `${GREEN}PASS${OFF} src/part-${i}/thing.test.js\n  thing ${i}\n    ✓ handles an error of the server (${i % 30} ms)\n    ✓ throws a TypeError without a name (3 ms)`)

const JAVASCRIPT: MadeUpLog[] = [
  {
    tool: 'javascript tests', name: 'vitest, one assertion of 1,800 files',
    log: gitlab('node:22', `$ npm ci\n${npmInstall}\n$ npx vitest run\n${vitestFine(1800)}
 ${RED}❯${OFF} src/basket/total.test.ts ${DIM}(3 tests | 1 failed)${OFF} 12ms
   ${RED}×${OFF} total > takes the voucher off once
${RED}⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯${OFF}

 FAIL  src/basket/total.test.ts > total > takes the voucher off once
AssertionError: expected 1300 to be 1500 // Object.is equality

- Expected
+ Received

- 1500
+ 1300

 ❯ src/basket/total.test.ts:41:23
     39|     const basket = { lines: [line], voucher }
     40|
     41|     expect(total(basket)).toBe(1500)
       |                           ^

 Test Files  1 failed | 1799 passed (1800)
      Tests  1 failed | 9120 passed (9121)`),
    reason: ['takes the voucher off once', 'expected 1300 to be 1500', 'total.test.ts:41'],
  },
  {
    tool: 'javascript tests', name: 'jest, the failure in the middle and errors that tests wanted',
    log: azure(`${jestFine(300)}
${many(40, (i) => `  console.error\n    Error: the server answered 500 (attempt ${i})\n      at retry (src/net/retry.js:${i + 10}:11)`)}
FAIL src/orders/export.test.js
  ● export › writes amounts with two digits

    expect(received).toEqual(expected) // deep equality

    Expected: "12.50"
    Received: "12.5"

      18 |   test('writes amounts with two digits', () => {
    > 19 |     expect(amount(12.5)).toEqual('12.50')
         |                          ^
      at Object.<anonymous> (src/orders/export.test.js:19:26)

${jestFine(500)}

Test Suites: 1 failed, 800 passed, 801 total
Tests:       1 failed, 3200 passed, 3201 total`),
    reason: ['writes amounts with two digits', 'Expected: "12.50"', 'Received: "12.5"'],
  },
  {
    tool: 'javascript tests', name: 'mocha, a time limit',
    log: bitbucket(`+ npm test

> shop@1.0.0 test
> mocha

${many(400, (i) => `    ✔ keeps order ${i}`)}
    1) waits for the queue

  400 passing (12s)
  1 failing

  1) queue
       waits for the queue:
     Error: Timeout of 2000ms exceeded. For async tests and hooks, ensure "done()" is called; if returning a Promise, ensure it resolves. (/build/test/queue.js)
      at listOnTimeout (node:internal/timers:588:17)

npm error Lifecycle script \`test\` failed with error:
npm error code 1`),
    reason: ['waits for the queue', 'Timeout of 2000ms exceeded', 'test/queue.js'],
  },
  {
    tool: 'javascript tests', name: 'a browser test that finds no button',
    log: azure(`Running 212 tests using 4 workers
${many(211, (i) => `  ✓  ${i + 1} [chromium] › e2e/page-${i}.spec.ts:12:5 › opens page ${i} (1.2s)`)}
  ✘  212 [chromium] › e2e/checkout.spec.ts:33:7 › pays with a card (30.1s)

  1) [chromium] › e2e/checkout.spec.ts:33:7 › pays with a card ──────────────

    Test timeout of 30000ms exceeded.

    Error: locator.click: Test timeout of 30000ms exceeded.
    Call log:
      - waiting for getByRole('button', { name: 'Pay now' })

      35 |   await page.goto('/checkout')
    > 36 |   await page.getByRole('button', { name: 'Pay now' }).click()
         |                                                       ^
        at /home/vsts/work/1/s/e2e/checkout.spec.ts:36:55

  1 failed
    [chromium] › e2e/checkout.spec.ts:33:7 › pays with a card
  211 passed (4.1m)`),
    reason: ['pays with a card', "name: 'Pay now'", 'checkout.spec.ts:36'],
  },
  {
    tool: 'javascript tests', name: 'a test file that cannot be loaded',
    log: gitlab('node:22', `${vitestFine(900)}

 FAIL  src/mail/letter.test.ts [ src/mail/letter.test.ts ]
Error: Cannot find module './templates' imported from '/builds/acme/shop/src/mail/letter.ts'
 ❯ src/mail/letter.ts:3:1
      1| import { join } from 'node:path'
      2|
      3| import { templates } from './templates'
       | ^

 Test Files  1 failed | 900 passed (901)
      Tests  4500 passed (4500)`),
    reason: ["Cannot find module './templates'", 'src/mail/letter.ts:3'],
  },
]

const pytestFine = (n: number) => many(n, (i) => `tests/test_part_${i % 60}.py::test_error_handling_${i} PASSED${' '.repeat(12)}[ ${String(Math.floor((i / n) * 99)).padStart(2)}%]`)
const PYTEST: MadeUpLog[] = [
  {
    tool: 'pytest', name: 'an assertion with its values',
    log: gitlab('python:3.13', `$ pytest -v
============================= test session starts ==============================
collected 2401 items

${pytestFine(2400)}
tests/test_ledger.py::test_rounds_up FAILED                              [100%]

=================================== FAILURES ===================================
________________________________ test_rounds_up ________________________________

    def test_rounds_up():
        ledger = Ledger(rate=Decimal("0.19"))
>       assert ledger.tax(Decimal("10.05")) == Decimal("1.91")
E       AssertionError: assert Decimal('1.90') == Decimal('1.91')
E        +  where Decimal('1.90') = tax(Decimal('10.05'))

tests/test_ledger.py:22: AssertionError
=========================== short test summary info ============================
FAILED tests/test_ledger.py::test_rounds_up - AssertionError: assert Decimal('1.90') == Decimal('1.91')
======================= 1 failed, 2400 passed in 61.20s (0:01:01) =======================`),
    reason: ['test_rounds_up', "assert Decimal('1.90') == Decimal('1.91')", 'tests/test_ledger.py:22'],
  },
  {
    tool: 'pytest', name: 'a fixture that fails before the test',
    log: bitbucket(`+ pytest
${pytestFine(700)}
==================================== ERRORS ====================================
____________________ ERROR at setup of test_reads_the_invoice ____________________

    @pytest.fixture
    def store():
>       return Store(os.environ["STORE_URL"])

tests/conftest.py:14:
E   KeyError: 'STORE_URL'

/usr/local/lib/python3.13/os.py:717: KeyError
=========================== short test summary info ============================
ERROR tests/test_invoice.py::test_reads_the_invoice - KeyError: 'STORE_URL'
======================== 700 passed, 1 error in 14.08s =========================`),
    reason: ["KeyError: 'STORE_URL'", 'test_reads_the_invoice', 'conftest.py:14'],
  },
  {
    tool: 'pytest', name: 'a file that cannot be collected',
    log: azure(`============================= test session starts ==============================
collected 812 items / 1 error

==================================== ERRORS ====================================
_____________________ ERROR collecting tests/test_reports.py _____________________
ImportError while importing test module '/home/vsts/work/1/s/tests/test_reports.py'.
Hint: make sure your test modules/packages have valid Python names.
Traceback:
tests/test_reports.py:4: in <module>
    from shop.reports import monthly_total
E   ImportError: cannot import name 'monthly_total' from 'shop.reports' (/home/vsts/work/1/s/shop/reports.py)
=========================== short test summary info ============================
ERROR tests/test_reports.py
!!!!!!!!!!!!!!!!!!!! Interrupted: 1 error during collection !!!!!!!!!!!!!!!!!!!!
=============================== 1 error in 2.31s ===============================`),
    reason: ["cannot import name 'monthly_total' from 'shop.reports'", 'tests/test_reports.py:4'],
  },
  {
    tool: 'pytest', name: 'the third of 60 failures is as clear as the first',
    log: gitlab('python:3.13', `${pytestFine(300)}
=================================== FAILURES ===================================
${many(60, (i) => `___________________________ test_country_${i} ___________________________

>       assert price("${i}") == ${i + 100}
E       assert ${i + 90} == ${i + 100}

tests/test_price.py:${i + 20}: AssertionError`)}
=========================== short test summary info ============================
${many(60, (i) => `FAILED tests/test_price.py::test_country_${i} - assert ${i + 90} == ${i + 100}`)}
======================= 60 failed, 300 passed in 9.10s =======================`),
    reason: ['assert 90 == 100', 'assert 92 == 102', '60 failed, 300 passed'],
  },
  {
    tool: 'pytest', name: 'a command that is not there',
    log: gitlab('python:3.13-slim', `$ pip install -r requirements.txt
${many(120, (i) => `Collecting package-${i}\n  Downloading package_${i}-1.0.0-py3-none-any.whl (12 kB)`)}
Successfully installed 120 packages
$ psql -f schema.sql
/usr/bin/bash: line 187: psql: command not found`, 127),
    reason: ['psql: command not found', 'psql -f schema.sql'],
  },
]

const goFine = (n: number) => many(n, (i) => `=== RUN   TestError${i}\n--- PASS: TestError${i} (0.00s)`)
const GO: MadeUpLog[] = [
  {
    tool: 'go', name: 'a failed comparison',
    log: gitlab('golang:1.26', `$ go test -v ./...
${goFine(3000)}
=== RUN   TestInvoiceTotal
    invoice_test.go:31: Total() = 420, want 421
--- FAIL: TestInvoiceTotal (0.00s)
${goFine(2000)}
FAIL
FAIL	example.test/shop/invoice	0.012s
ok  	example.test/shop/limits	0.301s
FAIL`),
    reason: ['Total() = 420, want 421', '--- FAIL: TestInvoiceTotal', 'invoice_test.go:31'],
  },
  {
    tool: 'go', name: 'a panic with its goroutines',
    log: azure(`${goFine(200)}
=== RUN   TestFeed
--- FAIL: TestFeed (0.00s)
panic: runtime error: invalid memory address or nil pointer dereference [recovered]
	panic: runtime error: invalid memory address or nil pointer dereference
[signal SIGSEGV: segmentation violation code=0x1 addr=0x18 pc=0x51f0a3]

goroutine 19 [running]:
example.test/shop/feed.(*Feed).Next(...)
	/home/vsts/work/1/s/feed/feed.go:44
example.test/shop/feed.TestFeed(0xc0000b6680)
	/home/vsts/work/1/s/feed/feed_test.go:19 +0x43
${many(400, (i) => `goroutine ${i + 20} [chan receive]:\nexample.test/shop/pool.worker(0x${i})\n	/home/vsts/work/1/s/pool/pool.go:30 +0x1f`)}
FAIL	example.test/shop/feed	0.031s
FAIL`),
    reason: ['nil pointer dereference', 'feed.go:44', 'TestFeed'],
  },
  {
    tool: 'go', name: 'a build that does not compile',
    log: bitbucket(`+ go build ./...
${many(80, (i) => `go: downloading example.test/errors/v${i} v${i}.0.1`)}
# example.test/shop/store
store/store.go:52:9: undefined: orderByDate
store/store.go:61:18: cannot use id (variable of type int) as string value in argument to s.find`),
    reason: ['store/store.go:52:9: undefined: orderByDate', 'cannot use id (variable of type int) as string'],
  },
  {
    tool: 'go', name: 'two goroutines at the same variable',
    log: gitlab('golang:1.26', `$ go test -race ./...
${many(60, (i) => `ok  	example.test/shop/part${i}	0.${i}s`)}
==================
WARNING: DATA RACE
Write at 0x00c0000b4018 by goroutine 9:
  example.test/shop/pool.(*Pool).add()
      /builds/acme/shop/pool/pool.go:27 +0x44

Previous read at 0x00c0000b4018 by goroutine 8:
  example.test/shop/pool.(*Pool).size()
      /builds/acme/shop/pool/pool.go:33 +0x3a
==================
--- FAIL: TestPool (0.01s)
    testing.go:1617: race detected during execution of test
FAIL
FAIL	example.test/shop/pool	0.040s`),
    reason: ['pool.go:27', 'race detected during execution of test'],
  },
  {
    tool: 'go', name: 'a package that took too long',
    log: gitlab('golang:1.26', `${many(900, (i) => `ok  	example.test/shop/part${i}	0.01s`)}
panic: test timed out after 10m0s
	running tests:
		TestReconnect (9m58s)

goroutine 88 [running]:
testing.(*M).startAlarm.func1()
	/usr/local/go/src/testing/testing.go:2484 +0x394
${many(700, (i) => `goroutine ${i + 90} [select]:\nnet/http.(*persistConn).writeLoop(0xc000${i})\n	/usr/local/go/src/net/http/transport.go:2590 +0x9f`)}
FAIL	example.test/shop/line	600.013s
FAIL`),
    reason: ['test timed out after 10m0s', 'TestReconnect (9m58s)'],
  },
]

const mavenFine = (n: number) => many(n, (i) => `[INFO] Running shop.part${i}.ErrorPageTest\n[INFO] Tests run: 9, Failures: 0, Errors: 0, Skipped: 0, Time elapsed: 0.0${i % 9} s -- in shop.part${i}.ErrorPageTest`)
const mavenTail = `[INFO] ------------------------------------------------------------------------
[INFO] BUILD FAILURE
[INFO] ------------------------------------------------------------------------
[INFO] Total time:  01:22 min
[ERROR] Failed to execute goal org.apache.maven.plugins:maven-surefire-plugin:3.5.2:test (default-test) on project shop: There are test failures.
[ERROR]
[ERROR] See /builds/acme/shop/target/surefire-reports for the individual test results.
[ERROR] -> [Help 1]
[ERROR]
[ERROR] To see the full stack trace of the errors, re-run Maven with the -e switch.
[ERROR] Re-run Maven using the -X switch to enable full debug logging.
[ERROR] [Help 1] http://cwiki.apache.org/confluence/display/MAVEN/MojoFailureException`
const JAVA: MadeUpLog[] = [
  {
    tool: 'maven and gradle', name: 'a wrong total',
    log: gitlab('maven:3-eclipse-temurin-21', `${many(1500, (i) => `Downloading from central: https://repo.maven.apache.org/maven2/org/part/${i}/part-${i}.pom\nProgress (1): ${i} kB`)}
${mavenFine(500)}
[ERROR] Tests run: 4, Failures: 1, Errors: 0, Skipped: 0, Time elapsed: 0.05 s <<< FAILURE! -- in shop.money.PriceTest
[ERROR] shop.money.PriceTest.addsTheTax -- Time elapsed: 0.01 s <<< FAILURE!
org.opentest4j.AssertionFailedError: expected: <119> but was: <118>
	at org.junit.jupiter.api.AssertionUtils.fail(AssertionUtils.java:55)
	at shop.money.PriceTest.addsTheTax(PriceTest.java:27)

${mavenFine(400)}
[INFO] Results:
[INFO]
[ERROR] Failures:
[ERROR]   PriceTest.addsTheTax:27 expected: <119> but was: <118>
[INFO]
[ERROR] Tests run: 8104, Failures: 1, Errors: 0, Skipped: 0
[INFO]
${mavenTail}`),
    reason: ['expected: <119> but was: <118>', 'PriceTest.java:27', 'addsTheTax'],
  },
  {
    tool: 'maven and gradle', name: 'a class that does not compile',
    log: azure(`[INFO] Compiling 214 source files with javac [debug release 21] to target/classes
[INFO] -------------------------------------------------------------
[ERROR] COMPILATION ERROR :
[INFO] -------------------------------------------------------------
[ERROR] /home/vsts/work/1/s/src/main/java/shop/stock/Warehouse.java:[48,17] cannot find symbol
  symbol:   method reserve(java.lang.String,int)
  location: class shop.stock.Shelf
[INFO] 1 error
[INFO] BUILD FAILURE
[ERROR] Failed to execute goal org.apache.maven.plugins:maven-compiler-plugin:3.13.0:compile (default-compile) on project shop: Compilation failure
[ERROR] -> [Help 1]`),
    reason: ['Warehouse.java:[48,17] cannot find symbol', 'method reserve(java.lang.String,int)'],
  },
  {
    tool: 'maven and gradle', name: 'gradle, an exception in a test',
    log: bitbucket(`+ ./gradlew test
${many(300, (i) => `> Task :part${i}:compileJava UP-TO-DATE\n> Task :part${i}:test`)}
> Task :booking:test

CalendarTest > freeOnABorder() FAILED
    java.lang.IndexOutOfBoundsException: Index 24 out of bounds for length 24
        at java.base/jdk.internal.util.Preconditions.outOfBounds(Preconditions.java:100)
        at shop.booking.Calendar.isFree(Calendar.java:39)
        at shop.booking.CalendarTest.freeOnABorder(CalendarTest.java:52)

61 tests completed, 1 failed

> Task :booking:test FAILED

FAILURE: Build failed with an exception.

* What went wrong:
Execution failed for task ':booking:test'.
> There were failing tests. See the report at: file:///opt/atlassian/pipelines/agent/build/booking/build/reports/tests/test/index.html

* Try:
> Run with --scan to get full insights.

BUILD FAILED in 1m 12s`),
    reason: ['freeOnABorder() FAILED', 'Index 24 out of bounds for length 24', 'Calendar.java:39'],
  },
  {
    tool: 'maven and gradle', name: 'a cause below 80 lines of a framework',
    log: gitlab('maven:3-eclipse-temurin-21', `${mavenFine(200)}
[ERROR] shop.web.StartTest.starts -- Time elapsed: 3.2 s <<< ERROR!
java.lang.IllegalStateException: Failed to load ApplicationContext
${many(80, (i) => `	at org.framework.context.support.Part${i}.refresh(Part${i}.java:${i + 100})`)}
Caused by: org.framework.beans.BeanCreationException: Error creating bean with name 'ledger'
${many(40, (i) => `	at org.framework.beans.factory.Part${i}.create(Part${i}.java:${i + 10})`)}
Caused by: java.lang.IllegalArgumentException: shop.ledger.currency must be set
	at shop.ledger.LedgerConfig.ledger(LedgerConfig.java:31)
	... 88 more

[ERROR] Errors:
[ERROR]   StartTest.starts » IllegalState Failed to load ApplicationContext
${mavenTail}`),
    reason: ['shop.ledger.currency must be set', 'LedgerConfig.java:31', 'StartTest.starts'],
  },
  {
    tool: 'maven and gradle', name: 'a package that cannot be fetched',
    log: azure(`${many(300, (i) => `Downloaded from central: https://repo.maven.apache.org/maven2/org/errors/${i}.jar (12 kB at 1.2 MB/s)`)}
[INFO] BUILD FAILURE
[ERROR] Failed to execute goal on project shop: Could not resolve dependencies for project shop:shop:jar:1.0: The following artifacts could not be resolved: test.example:prices:jar:4.2.0 (absent): Could not find artifact test.example:prices:jar:4.2.0 in central (https://repo.maven.apache.org/maven2) -> [Help 1]
[ERROR] To see the full stack trace of the errors, re-run Maven with the -e switch.`),
    reason: ['Could not find artifact test.example:prices:jar:4.2.0'],
  },
]

const DOTNET: MadeUpLog[] = [
  {
    tool: 'dotnet', name: 'xunit, two values',
    log: azure(`${many(700, (i) => `  Passed Shop.Tests.Part${i}.ReturnsAnErrorWithoutAName [${i % 9} ms]`)}
  Failed Shop.Tests.InvoiceTests.PrintsTheTotal [14 ms]
  Error Message:
   Assert.Equal() Failure: Strings differ
           ↓ (pos 3)
Expected: "12,50"
Actual:   "12.50"
  Stack Trace:
     at Shop.Tests.InvoiceTests.PrintsTheTotal() in /home/vsts/work/1/s/test/InvoiceTests.cs:line 44
${many(500, (i) => `  Passed Shop.Tests.Later${i}.Works [${i % 9} ms]`)}

Test Run Failed.
Total tests: 1201
     Passed: 1200
     Failed: 1
 Total time: 9.1 Seconds`),
    reason: ['PrintsTheTotal', 'Expected: "12,50"', 'InvoiceTests.cs:line 44'],
  },
  {
    tool: 'dotnet', name: 'a compiler error among 400 warnings',
    log: gitlab('mcr.microsoft.com/dotnet/sdk:10.0', `$ dotnet build
${many(400, (i) => `/builds/acme/shop/src/Part${i}.cs(12,9): warning CS8602: Dereference of a possibly null reference. [/builds/acme/shop/src/Shop.csproj]`)}
/builds/acme/shop/src/Orders/OrderStore.cs(88,21): error CS1061: 'Order' does not contain a definition for 'ShippedAt' and no accessible extension method 'ShippedAt' could be found [/builds/acme/shop/src/Shop.csproj]
${many(300, (i) => `/builds/acme/shop/src/Later${i}.cs(3,1): warning CS0618: 'Old' is obsolete [/builds/acme/shop/src/Shop.csproj]`)}

Build FAILED.

/builds/acme/shop/src/Orders/OrderStore.cs(88,21): error CS1061: 'Order' does not contain a definition for 'ShippedAt' and no accessible extension method 'ShippedAt' could be found [/builds/acme/shop/src/Shop.csproj]
    700 Warning(s)
    1 Error(s)`),
    reason: ['OrderStore.cs(88,21): error CS1061', "'ShippedAt'"],
  },
  {
    tool: 'dotnet', name: 'a package that is not there',
    log: bitbucket(`+ dotnet restore
  Determining projects to restore...
/opt/atlassian/pipelines/agent/build/src/Shop.csproj : error NU1101: Unable to find package Example.Prices. No packages exist with this id in source(s): nuget.org
  Failed to restore /opt/atlassian/pipelines/agent/build/src/Shop.csproj (in 1.2 sec).`),
    reason: ['error NU1101: Unable to find package Example.Prices'],
  },
  {
    tool: 'dotnet', name: 'an exception in a test host',
    log: azure(`${many(100, (i) => `  Passed Shop.Tests.Part${i}.Works [1 ms]`)}
The active test run was aborted. Reason: Test host process crashed : Unhandled exception. System.InvalidOperationException: The queue was closed twice.
   at Shop.Queue.Close() in /home/vsts/work/1/s/src/Queue.cs:line 71
   at Shop.Worker.Run() in /home/vsts/work/1/s/src/Worker.cs:line 20

Test Run Aborted with error System.Exception: One or more errors occurred.
Results File: /home/vsts/work/_temp/results.trx`),
    reason: ['The queue was closed twice', 'Queue.cs:line 71'],
  },
  {
    tool: 'dotnet', name: 'nunit, a list that is one short',
    log: gitlab('mcr.microsoft.com/dotnet/sdk:10.0', `${many(60, (i) => `  Passed Shop.Tests.Part${i}.HandlesFailures [1 ms]`)}
  Failed Shop.Tests.CsvTests.KeepsTheLastLine [22 ms]
  Error Message:
     Expected: property Count equal to 3
  But was:  2

  Stack Trace:
     at Shop.Tests.CsvTests.KeepsTheLastLine() in /builds/acme/shop/test/CsvTests.cs:line 19

Failed!  - Failed:     1, Passed:    60, Skipped:     0, Total:    61, Duration: 1 s - Shop.Tests.dll (net10.0)`),
    reason: ['KeepsTheLastLine', 'property Count equal to 3', 'CsvTests.cs:line 19'],
  },
]

const BUILDS: MadeUpLog[] = [
  {
    tool: 'builds', name: 'typescript, one error of a type',
    log: gitlab('node:22', `$ npx tsc --noEmit
src/basket/total.ts(18,31): error TS18047: 'basket.voucher' is possibly 'null'.
src/basket/total.ts(22,5): error TS2322: Type 'string' is not assignable to type 'number'.`, 2),
    reason: ["error TS18047: 'basket.voucher' is possibly 'null'", 'error TS2322'],
  },
  {
    tool: 'builds', name: 'a linter with one error among 900 warnings',
    log: azure(`${many(300, (i) => `/home/vsts/work/1/s/src/part-${i}.ts\n   4:7  warning  'x${i}' is assigned a value but never used  no-unused-vars\n   9:1  warning  Unexpected console statement  no-console\n  12:3  warning  Missing return type  explicit-return\n`)}
/home/vsts/work/1/s/src/session/guard.ts
  27:12  error  Expected '===' and instead saw '=='  eqeqeq

${many(100, (i) => `/home/vsts/work/1/s/src/z-${i}.ts\n   1:1  warning  File has too many lines  max-lines\n`)}
✖ 1001 problems (1 error, 1000 warnings)`),
    reason: ["error  Expected '===' and instead saw '=='", 'src/session/guard.ts'],
  },
  {
    tool: 'builds', name: 'an image whose step fails',
    log: bitbucket(`+ docker build -t shop .
#1 [internal] load build definition from Dockerfile
#1 DONE 0.0s
${many(200, (i) => `#8 ${i}.120 Get:${i} http://deb.debian.org/debian trixie/main amd64 liberror-perl all 0.17029-2 [29.0 kB]`)}
#9 [5/7] RUN npm run build
#9 0.612 > shop@1.0.0 build
#9 0.612 > vite build
#9 4.310 [vite]: Rollup failed to resolve import "chart.js" from "/app/src/pages/Report.tsx".
#9 4.310 This is most likely unintended because it can break your application at runtime.
#9 ERROR: process "/bin/sh -c npm run build" did not complete successfully: exit code: 1
------
 > [5/7] RUN npm run build:
------
Dockerfile:14
--------------------
  14 | >>> RUN npm run build
--------------------
ERROR: failed to solve: process "/bin/sh -c npm run build" did not complete successfully: exit code: 1`),
    reason: ['failed to resolve import "chart.js" from "/app/src/pages/Report.tsx"', 'Dockerfile:14'],
  },
  {
    tool: 'builds', name: 'the disk of the machine is full',
    log: gitlab('gcc:15', `$ make -j8
${many(1200, (i) => `[ ${Math.floor(i / 12)}%] Building CXX object src/CMakeFiles/shop.dir/error_page_${i}.cpp.o`)}
/usr/bin/ld: final link failed: No space left on device
collect2: error: ld returned 1 exit status
make[2]: *** [src/CMakeFiles/shop.dir/build.make:812: shop] Error 1
make[1]: *** [CMakeFiles/Makefile2:101: src/CMakeFiles/shop.dir/all] Error 2
make: *** [Makefile:91: all] Error 2`, 2),
    reason: ['No space left on device'],
  },
  {
    tool: 'builds', name: 'rust, a value that was moved',
    log: gitlab('rust:1.92', `$ cargo build
${many(250, (i) => `   Compiling thiserror v1.0.${i}`)}
error[E0382]: borrow of moved value: \`order\`
  --> src/orders.rs:57:20
   |
52 |     let order = Order::new(id);
   |         ----- move occurs because \`order\` has type \`Order\`, which does not implement the \`Copy\` trait
55 |     queue.push(order);
   |                ----- value moved here
57 |     println!("{}", order.id);
   |                    ^^^^^^^^ value borrowed here after move

For more information about this error, try \`rustc --explain E0382\`.
error: could not compile \`shop\` (bin "shop") due to 1 previous error`, 101),
    reason: ['borrow of moved value: `order`', 'src/orders.rs:57:20', 'value moved here'],
  },
]

export const MADE_UP_LOGS: readonly MadeUpLog[] = [...JAVASCRIPT, ...PYTEST, ...GO, ...JAVA, ...DOTNET, ...BUILDS]
