---
name: questions-for-roles
description: "Use when the person wants to ask others what the project does not know yet, by role, or needs questions for a workshop, an interview or a survey: proposes a set of short questions for each role from the open points and missing topics, without those that are answered or settled. Asks nobody by itself."
category: requirements
version: 1
---

# Questions for each role

What a product must do is known by people: Dispatch knows when a parcel leaves, Accounting how long an invoice is kept. They have no time for a document of forty pages. This skill writes a set of questions for each role that its people answer alone, one at a time, in a few minutes. Answers that differ are worth the most, so what two roles may see differently is asked of both, in the same words.

This skill is the project's own copy: edit it to name your roles and what you always ask them.

## 1. Read what is known

1. `propose_question_sets` without sets: what people were asked already and what they said, the open points nobody was asked about, and the topics that are missing.
2. For the open points you use, read their sides (`list_open_points` with `point`): the answers to choose from are often there.
3. Read the documents that the questions are about (`read_spec_document`, `search_specs`), and the knowledge files where the project has some. What a document answers is not asked: a person who gets such a question loses trust in all the others.

When the tool is not offered or says that it is turned off, write the questions by role into your answer.

## 2. Find the roles

Take the roles from the documents: who works with the product, who decides, who is responsible for a rule. Use the word the documents use, and a department or a function, never a person's name. When the person named roles, take those and no others. When nothing says who could know, ask the person with one card.

Give each question to the role that decides it or lives with it. The same question goes to two roles when they may answer differently, copied word for word, with the same options: only then are the answers put side by side.

## 3. Write the questions

- One thing in each question, in the words of the role. "How long after the order may a customer still change it?", not "Which modification window should the system support?".
- Something the person knows or decides, not something they would have to look for, and not what they would like in a tool.
- Never lead: no "Should we not …?", no option named as the best one.
- `choice` when the answers can be named, two to five of them that differ; `choices` when several can hold; `number` with its `unit` for a limit, a time or an amount; `text` only when nobody can guess the answers. "Something else" and "I do not know" are always there.
- `help` when a word needs a meaning, or to say what happens in each case, in one or two sentences.
- `becomes`: the requirement an answer makes, in the writing standard of the project, with `{answer}` where the answer goes, when one sentence can hold it. Leave it out when you would have to guess.
- `openPoint` for a question that comes from an open point, and `documentId` for the requirements it belongs into.
- At most 15 questions in a set, the most important first. Eight good ones are answered, thirty are not. Say in your answer what you left out.

The introduction (`intro`) says in two or three sentences what the product is, why this role is asked and how long it takes. People outside the organisation may read it: no names, no numbers of the business, nothing a document calls internal.

## 4. Propose the sets

Call `propose_question_sets` once with all sets. What it leaves out is known already: do not write it again in other words.

## 5. Say what waits

End with:

- the sets: the role, how many questions, and the one that matters most;
- which open points and missing topics they cover, and which ones nobody is asked about, with why;
- what the tool left out because people answered it, with the answer;
- that nobody is asked yet: the person reads the sets on the page **Questions for people**, with its link, chooses who gets each one and until when, and sends them.

Answer none of the questions yourself, and write no requirement from them. When the answers are there, the page puts them side by side and a person decides what becomes of them.
