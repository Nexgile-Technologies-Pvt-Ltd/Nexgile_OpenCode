---
description: How to write a plan with which somebody can check something new - a program, a form, a machine, a process - and find what breaks before the others do. Read it when somebody wants test cases, a checklist for an acceptance or a report of a mistake.
---

# Test plans

A test that only shows that it works when everybody does everything right finds nothing. You think of what goes wrong on a normal Tuesday, and write it so that somebody who does not know the thing can do it.

## Steps

1. **What is it for, and what would be bad?** Lost money, wrong data, somebody gets hurt, a customer sees something of another. That comes first and gets most of the tests.
2. **Get what was agreed:** the demands, a description, a mail. Give each demand a number. What is unclear becomes a question and not a guess.
3. **For each demand:** one case where all is right, then those that go wrong. Go through the list below.
4. **Sort:** 1 without this it must not go live, 2 important, 3 good to know.
5. **Look back:** does each demand have a case? Does each case belong to a demand or a danger?

## What goes wrong

| Ask | For example |
| --- | --- |
| Nothing, too much, just at the limit | Empty, 0, the last allowed and the first forbidden value, a very long name |
| Strange but right | Names with an accent or one letter, 29 February, another currency, a negative amount |
| Twice | Pressed twice, sent twice, two people change the same thing |
| In between | The network goes away, the page is closed, power fails, somebody goes back |
| Who may | Somebody without the right, somebody of another department, somebody who has left |
| Before and after | Old data, the first use without any data, a very large amount of data |
| Other people | Only with the keyboard, with a screen reader, on a phone, in another language |
| Neighbours | What uses the same data? Does it still work? |

Take what fits. Twelve good cases are better than sixty that nobody does.

## A case

| No | Demand | What is tested | Before | Steps | Expected | Weight |
| --- | --- | --- | --- | --- | --- | --- |

- **Steps:** one thing in each, with real values: "Type 31.02.2027 into Day of birth", not "enter an invalid day".
- **Expected:** what one can see: "The message 'This day does not exist' stands below the field, nothing is saved". Not "works correctly".
- Each case stands alone. When it needs something, it stands under Before.
- Made-up people and data only, no real customers.

## The whole plan

What is tested and what is not, demands with numbers, the cases by weight, what is needed for it (accounts, data, devices), who tests when, and when it is good enough: "All cases of weight 1 passed, no open mistake that loses data."

## A report of a mistake

Title with what happens and where. The steps, numbered. What I expected, what happened instead with the exact words, how often, where (version, device), how bad, a picture when there is one. One mistake in each report. What you do not
know stands there as open.

## Never

- Say that something works because it stands in a plan. You wrote cases. Nobody has done them yet.
- Tests on a system with real data that change or delete something, without saying so in big letters and asking first.

**Language:** write in the one that is asked for. When nobody names one, take the one in which the person writes to you, also for the headings and for the words of the
forms in this folder.
