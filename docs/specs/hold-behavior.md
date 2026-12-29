# Hold today's behaviour with tests

Old code often has no tests. When a rule in it changes, nobody can tell afterwards what else changed. So before a spec
changes such a rule, write tests that hold how the code behaves today. After the change exactly the tests of the changed
rules need a new value, and every other test still passes.

Nexgile finds the rules that no test holds, makes the work items for these tests, lets the spec's own work wait for them,
and looks at the pull requests on both sides of the change.

## Rules without a test

The page **Impact** of a spec ([impact.md](impact.md)) has a section **Rules without a test**: the rules that the spec
changes, and their neighbours, which rest on code that the change touches. For each it shows the values on both sides of
the rule's limits. "An order of 100.00 EUR or more gets 5 percent off" gives 99.99, 100.00 and 100.01.
A list of values, such as "5, 6, 7 and 8 data bits", has no limit, so nothing is shown beside it. Neither
has a value that the program only writes, such as "defaults to 25" or "with collection amount 0".

A rule has a test when one of these is true:

- A live test case ([tests.md](tests.md)) checks a criterion that changes the rule.
- The rule is held by hand (see below), and nobody deleted its test case.
- Tests in the repository reach the routine that the rule's evidence is in ([rule-evidence.md](rule-evidence.md)). The code
  graph finds them, so the agent's machine must have been awake for the report. A test that sends a request to a route which
  leads to the routine counts too (`PUT /api/items/1` through `HttpClient`, `MockMvc`, `supertest` or a framework's test client).

A rule with a test is not listed. When the code could not be looked at, or no code is named for the rule, nobody knows
whether it has a test. The rule is then listed as **Not known whether it has a test**, and is not chosen at first. The heading then
says **Rules that may have no test**. Wake the agent's machine and look again to find out.

**A repository without any test** needs no machine for that: the list of its files on the Git host says it, so its rules have no test
also while the machine sleeps. Nexgile says so only when it is sure. Nobody knows it, as before, when the list is cut, when a file or
folder is called something like a test, when the repository has a submodule, or when it has code in a language that keeps its tests
beside the code or gives them no name of their own (such as Rust, COBOL, PL/SQL or Delphi).

A test that reaches the routine is not always a test of this rule. When you know that it is not, make the work item for the
tests yourself.

It can also be the other way round. A test that calls the code in a way which only shows while it runs, such as by a name that is
put together or through a mock, is not found. That is why the page says that no test **was found**. When you know the test, take the
rule out of the choice before you press **Hold today's behaviour**.

## Hold today's behaviour

Editors and above choose the rules and press **Hold today's behaviour**. The rules that are known to have no test are chosen
already.

- Nexgile makes **one work item for each module** (the folder that the code of the rules is in), with the rules, their
  code, and the values to test. The rules that the spec changes come first. An item has at most 20 rules.
- The items are of the type Test. Their lines are at the start of the spec's `tasks.md`, before its own tasks.
- The text of an item is made from the rules, without a model. It says: assert what the code does today, also when it looks
  wrong; do not change the code of the product; where the repository has no tests yet, set up what its language uses most, as small
  as it can be, and say how the tests are run; name each test after its rule, with the rule's id;
  keep the values of a test away from the limits of the other rules, so that it fails only when its own rule changes.
- The spec's items that **change one of these rules wait** for the item. An item waits when one of its criteria changes a rule
  that is held there, or when the item holds neighbours. While no item of the spec names such a criterion, the items that
  name no criterion wait. Items that come later, from a new plan, wait too.
- Nobody can start a waiting item in the cloud by accident: the dialog names what it waits for, and only **Start anyway**
  starts it ([run-in-cloud.md](run-in-cloud.md)). A person can also remove the dependency. It is not added again.
- A rule that an item of the project holds already is not held twice. When another spec made that item, this spec waits for
  it too.
- A rule of another project can be held only from a spec of that project.

An **oddity** that is kept on purpose is held the same way, one work item for one oddity: **Plan a test that holds it** on
its page ([oddities.md](oddities.md#keep-or-fix)).

### By hand

Some rules cannot be tested by a program, such as what a printed page looks like. Choose **By hand** for them. The rule gets a
draft test case, "Today: …", with a step for each value. The case is linked to the rule ([tests.md](tests.md#cases-and-rules)). A
person carries it out on the system as it is, and writes down what the system does. The work item names the case.

## The pull request with the tests

Work item and pull request are linked as always ([pull-requests.md](pull-requests.md)). The drift check
([drift-checks.md](drift-checks.md)) of a pull request for such an item has a part **Tests of today's behaviour**:

- When the pull request changes only tests, and what tests read, it says so.
- When it changes a **file of the product**, it warns and names the file, and the check does not succeed: what the tests hold may
  not be today's behaviour any more.
- Files of the build, such as `package.json` or the settings of continuous integration, are named so that somebody looks at them.
  A first test often needs a test tool, so they are no difference.

Nexgile keeps which test files name which rule. It finds the rule's id in the lines that the pull request adds, also in the
form `test_req_chk_002` or `testReqChk002`. For a rule without an id it looks for the first words of the rule.

## The pull request with the change

The check of a later pull request compares its files with those tests:

- For each rule that the spec changes it names the tests that **need a new value**, and says when they were not changed yet.
- A changed test file that holds only rules which the spec does **not** change is a difference: that behaviour had to stay. The
  check does not succeed.
- A test file that holds changed and unchanged rules together is named with both. Nexgile reads which files are changed, not
  which test in them. Keep the tests of a rule in a file of their own when you can.

On the page Impact, **Rules held as they are today** lists each held rule with its item, the item's status, its tests, and
whether these have to change with the spec or have to stay as they are. When the item is done and none of its tests names a
rule, the list says so at that rule. A new pull request for the item brings the list up to date.

## Who may do what

| What | Who |
|---|---|
| See the rules without a test, and what holds a rule | Everybody who may read the spec and its tests. A Guest does not see the page Impact. |
| **Hold today's behaviour** | Editors and above |
| **By hand** | Editors and above who may write test cases |
| **Start anyway**, or remove a dependency | Whoever may change the work item |

The report that was kept with an approval does not have this section, because what holds a rule is as it is now, and not as it was that
day.

## For administrators

- The kill switch `specs.hold_behavior` turns the button and the part of the check off
  ([kill-switches.md](../runbooks/kill-switches.md)). Work items, dependencies and test cases that were made stay.
- The audit log has `specs.impact.held`: how many rules, how many of them by hand, and how many items. Never a rule or a file.
- When the host's list of changed files cannot be read, the check goes on without this part.

For developers: the items and what waits for them are in `apps/platform-api/src/specs/holds/`, their text and the limits of a rule in
`packages/spec-model/src/hold-behavior.ts`, and the part of the check in `apps/platform-api/src/drift/held.ts`.
