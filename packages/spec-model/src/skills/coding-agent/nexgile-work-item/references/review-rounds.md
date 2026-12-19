# Reviewing your own diff in rounds

A round is one careful read of the whole change, as a reviewer who did not write it would read it. You do at least one
round and at most three, before the pull request is set In review.

## One round

1. **Look at the whole diff** from the branch point (`git diff <main branch>...HEAD`), not only the last commit.
2. **Check every acceptance criterion.** For each one, find the code that meets it and the test or step that shows
   it. A criterion with no check is a finding.
3. **Go through the list below** and note what you find.
4. **Fix** each finding in its own commit, with the key in the message.
5. **Write the round** in `review-log.md`: the commit range, the table of criteria, the findings and their fixes.

Stop after a round that finds nothing to fix. When the third round still finds something, write it down in the log
and in the status note of In review, so that people decide.

## What to look for

- **Scope**: changes the item did not ask for, files changed by accident, leftover debugging, formatting churn.
- **Behaviour**: the empty case, the largest allowed input and one over it, errors and timeouts, a second click or a
  retry, a person without the right, and the item's own edge cases from its criteria and design.
- **Tests**: a test for each criterion and each bug you fixed, tests that fail without the change, no test skipped or
  weakened to pass.
- **Security**: input checked where it comes in, no credential in code, logs or messages, no new way around a check
  the code had.
- **The repository's ways**: its naming, structure and error handling; its instructions file; the docs and changelog
  it keeps with a change.
- **Readability**: names that say what things are, comments where the reason is not obvious, no dead code.

## When a criterion cannot be met

Do not change the criterion yourself. Say on the item with `add_comment` what stands in the way and what you propose,
or propose a change to the spec with `suggest_spec_change`, and write it in the log.
