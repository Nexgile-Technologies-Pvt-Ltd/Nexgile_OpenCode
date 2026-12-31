---
name: find-missing-tests
description: "Load this before you write tests for behaviour that has none, or look for such behaviour: which places are worth a test first, how to get a coverage file from the usual test tools, how to write tests that look at what a caller sees, and how to see each of them fail once. Not for a test that is red (use debugging)."
---

# Find behaviour without a test, and test it

Coverage says which lines no test runs. It does not say what matters, and a line that a test runs can still break
unnoticed. So the question is always: **what could go wrong here tomorrow without anybody noticing?**

## 1. Which places come first

1. Money, rights, deleting, and what is sent to somebody outside.
2. Limits and refusals: `if (discount > 50) throw`. The usual test takes a value in the middle, and nobody would notice
   a `>` that becomes a `>=`.
3. What happens when something else fails: the network is away, the file is empty, the answer has another shape.
4. Work with dates, time zones, rounding, sorting, and texts that are put together.
5. Code that many others call.

Leave alone: code that a tool made, plain data, one line that only passes something on, settings, and code that will go.
A test for these costs time at every change and finds nothing.

Before you say that something has no test, look for one: the same name in the folders of the tests, in tests of whoever
calls it, and in the tests of the whole page or address. Tested from far away is tested.

## 2. Get the coverage

Use what the repository already does (`package.json`, `Makefile`, the files of its build). Otherwise:

| Tests with | Command | File |
| --- | --- | --- |
| Node's own runner | `node --test --experimental-test-coverage --test-reporter=lcov --test-reporter-destination=lcov.info` | `lcov.info` |
| Jest | `npx jest --coverage --coverageReporters=lcov` | `coverage/lcov.info` |
| Vitest, when its coverage package is there | `npx vitest run --coverage --coverage.reporter=lcov` | `coverage/lcov.info` |
| Bun | `bun test --coverage --coverage-reporter=lcov` | `coverage/lcov.info` |
| pytest | `coverage run -m pytest && coverage xml`, or `pytest --cov --cov-report=xml` | `coverage.xml` |
| Go | `go test ./... -coverprofile=cover.out` | `cover.out` |
| Maven or Gradle with JaCoCo | `mvn verify`; `gradle test jacocoTestReport` with its XML report on | `jacoco.xml`, `jacocoTestReport.xml` |
| .NET | `dotnet test --collect:"XPlat Code Coverage"` | `coverage.cobertura.xml` |
| PHPUnit, with Xdebug or PCOV | `vendor/bin/phpunit --coverage-clover clover.xml` | `clover.xml` |
| Rust, when cargo-llvm-cov is there | `cargo llvm-cov --lcov --output-path lcov.info` | `lcov.info` |

Add no package for it. When it cannot be had, count the tests that pass before and after, and say so. Never commit the
coverage file.

## 3. Write the test

- **Behaviour, not lines.** What goes in, what comes out, what is refused, what stands in the store afterwards. A test
  that repeats the code says nothing, and one that holds the code to its present shape stops every later change.
- Find out first what is right: names, documents, callers, other tests. **When what the code does looks wrong, do not
  write a test that says it is right.** Leave it out, and tell the person.
- The way of the tests that are there: their folder, names, helpers and made-up data.
- At a limit take three values: just below it, at it, just above it. Then nothing, one, and very many where it matters.
- Replace only what is outside (the network, the clock, chance), as near to the edge as you can. A test that replaces
  everything around ten lines tests its own replacements.
- One reason to fail for each test, and a name that says it: `a discount above 50 % is refused`.
- No waiting for a time to pass, no order between tests, no real address and no real person's data.

## 4. See it fail once

A test that was never red checks nothing until you have seen it. For each new one: break the behaviour (turn the `>`
around, take the check out, return early), run it, see it red for the right reason, put the code back, see it green. If
it stays green while the code is broken, the test is wrong.

Then run all tests, and the coverage once more. Say in the pull request which behaviour each test holds, and the
coverage of the file before and after.
