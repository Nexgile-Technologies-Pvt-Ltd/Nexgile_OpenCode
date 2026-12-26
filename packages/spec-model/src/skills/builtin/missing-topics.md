---
name: missing-topics
description: "Use when the person asks what is missing altogether, what nobody thought of, whether the requirements are complete, or for a check before an offer or an approval: goes through the topics a product of this kind needs (accounts, wrong input, undo, export, support and others), proves the covered ones with the document's words and lists the missing ones. Never fills one in."
category: requirements
version: 3
---

# Missing topics

A review of a document finds what is written badly. It does not find what nobody wrote: who may see whose orders, what happens with a wrong entry, how somebody gets their data out. Such a gap costs little now and a lot after the code is there. This skill goes through a list of topics that products of this kind need, looks for each in the project's documents, and says which ones nobody speaks of.

This skill is the project's own copy: edit it to say what your team wants to hear first.

## 1. Find out what the project builds

1. `list_topics` without arguments. When a person chose the kind of system, or an earlier check named it, the topics come at once.
2. When it asks for `systems`: take them from the project's documents (`web_shop`, `internal_tool`, `api`, `batch`, `mobile_app`, `data_platform`, `machine_control`). Several can fit, such as a shop with an app. Say which you took and why. When the documents do not say it, ask with one card and stop.
3. When the project has no document yet that says something about the product, say that. An empty project is not missing 25 topics, it is missing its first text: offer to write the vision or the first requirements instead, and record nothing.

When `list_topics` is not offered or says that the check is turned off, say so and answer from the documents without recording.

## 2. Judge each topic

For every topic read its question, then its passages.

- **Covered**: somebody who builds the product finds the answer to every part of the question. Many a question asks two or three things: take it apart, and find for each part the words that decide it. Quote them, copied exactly, with their document. One sentence that only names the subject is not an answer: "Customers have an account" does not say how they sign in or who sees what.
- **Partly**: something is decided, and a part of the question has no words that decide it. "The service gives the sum of the durations" says that times are added up, not whether an hour in which two ran at the same time is one hour or two. Quote what is decided and write in the note what is open.
- **Missing**: nothing decides it. A topic without a passage is not missing yet: people use other words. Search with `search_specs` for two or three other words for the thing, in the language of the documents, and read what it finds. Write in the note which words you looked for.
- **Not relevant**: it cannot matter for this product, for a reason the documents give, such as money in a product without prices. Write the reason in the note. When you are not sure, it is missing: a person can take it out with one press, and nobody sees a topic you took out too early.

Read the document (`read_spec_document`) where a passage breaks off before it answers the question.

A criterion of the project's constraints counts as much as one of a feature. A plan or a task that promises to think about it does not.

## 3. Record what you found

Call `record_topics` with all topics of the page in one call. When something is refused, correct it and send only that. When `list_topics` gave a `nextCursor`, go on with the next page until there is none.

Topics that a person called not relevant are listed apart: do not judge them, do not record them and do not bring them up again.

## 4. Say what is missing

End with:

- how many topics you looked for, in how many documents, and how many are covered, partly covered and missing;
- the missing ones first, in the order in which a gap would cost most here: each by its name, with its question, one line each. No answer of your own: you may show the two example answers when the person asks what is meant;
- the partly covered ones with what stays open;
- those you think do not matter, with your reason, for the person to confirm;
- where the whole table stands: the page **Topics** of the project, with a link. There a person makes an open point of a missing topic, asks for a text, or takes it out.

Then offer one next step for the first two or three missing topics: ask the person the questions, or suggest where the text belongs. Do not write requirements for a missing topic before a person answered its question.

Do not say that nothing else is missing: the list has the topics products like this one usually need, and the team knows its own.
