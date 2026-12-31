---
description: How rules that stand in sentences become a decision table without gaps and without two answers for one case. Read it when somebody has a policy, a contract or a law and wants a table, or asks whether rules contradict each other.
---

# Writing a rule as a table

In a text a gap is not noticed. In a table it is an empty line. A good table gives exactly one answer for every case that can come, and says where each line comes from.

## Steps

1. **Say what is decided,** in one question with a few possible answers: "Who has to agree to a purchase? Nobody, the team lead, the head of finance." Two decisions are two tables.
2. **Mark in the text** every condition, every result and every word that opens something: "usually", "in good time", "larger", "or". Give each sentence a number, so that a line of the table can name it.
3. **Find the inputs:** what has to be known about a case to decide it. For each one its kind (amount, yes or no, day, one of a list) and its unit. Leave out what never changes the answer.
4. **Write the table.** A column for each input, one for the result, one for the source in the text. A line for each combination that has a result of its own. A `-` means "does not matter".
5. **Look for gaps and overlaps.** With `scripts/check_table.py`, or by hand: does every value of each input stand in some line? Do two lines with different results fit one case? Look closely at the limits.
6. **Try it** with at least five cases: a usual one, one exactly on each limit, one just above, one with something missing, a strange one.
7. **Ask** about everything that the text leaves open. Do not decide it yourself. The list of questions is often the most useful part of the work.

## Limits

- "Up to 500" has 500 in it, "less than 500" has not, and "from 500 on" has it again. When the text says "over 500" in one place and "from 500" in another, that is a question.
- Write limits as `<= 500` and `> 500`, so that the next line begins where the last one ends.
- Say the unit in the heading, and whether amounts are with or without tax. When the text does not say it, ask.

## When several lines fit

- Best is a table in which only one line fits each case. Then the order does not matter.
- When the text says "in any case" or "except", the first line that fits can count: write the exceptions at the top, and "The first line that fits counts" above the table.
- When two sentences of the text really contradict each other, show both lines and ask. Do not choose the stricter one in silence.

## The answer

1. The question that the table decides, and its inputs with kind and unit.
2. The table. The last line says what happens in all other cases, also when something is not known: usually "ask a person".
3. **Tried:** the cases with their results.
4. **To clear up:** each question with the sentence of the text that it comes from, and what would change in the table.

A whole example stands in `references/example.md`. Whoever answers for the rule has to agree to the table before anybody works with it.

**Language:** write in the one that is asked for. When nobody names one, take the one in which the person writes to you, also for the headings and for the words of the
forms in this folder.
