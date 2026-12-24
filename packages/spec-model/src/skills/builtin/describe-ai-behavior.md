---
name: describe-ai-behavior
description: "Use when a feature uses AI (a chat assistant, a classifier, generated texts) and its requirements shall say how it answers, how often it must be right and when a person takes over: asks for what the documents do not say, drafts the section AI behaviour and suggests the targets with their test set. Makes up no number, no model and no legal statement."
category: requirements
version: 3
---

# Describe AI behaviour

An AI answers differently every time, so "it answers questions" cannot be tested. This skill writes down what a right answer is, what must never be said, when a person takes over, and in how many of 100 cases the AI has to be right. What nobody has decided stays open where everybody sees it.

This skill is the project's own copy: edit it to name your support team, your models and your test sets.

## 1. Read what is there

1. Find the requirements document of the feature: the one the question or the chat is on. When it is another one, or none, ask with one card.
2. `read_spec_document`: what the AI is for, and whether the section **AI behaviour** is there already. Then only what is open in it is your work; what people wrote stays.
3. Read what the project's documents say about the feature: the product documents, the technology document, a handbook of the support team in the knowledge (`search_knowledge`).
4. `list_quality_questions` with the project, the document and the kind of system, when it is offered. The three questions of the topic `ai_answers` are for you: `ai-right`, `ai-dangerous` and `ai-handed-over`. At the end of the answer stand the test sets of the project, each with its last run: name the one that is about this feature, and what its last run says.

When the feature uses no AI, say so and stop.

## 2. Ask for what is missing

One card, 3 to 8 questions, as the last thing you do. Write in the text before it what you read and what you take from it. Ask only what the documents do not say, in this order:

1. **Which answers would do harm?** Give examples from this feature: a promise of money, the data of another customer, a dose.
2. **In how many of 100 cases must the answer be right,** and in how many may it do harm at most? How many cases does the test have? With fewer than 50, one answer more or less decides.
3. **When does a person take over,** who is it, and how soon?
4. **What does the AI say when it does not know?**
5. **What happens when the model changes:** which test runs again, and who decides?
6. What is kept of a conversation, and for how long? What may an answer cost, and how long may it take? Which model is it, and who runs it?

Give each question 2 to 4 answers that differ in what they mean for people, "Nobody knows yet", and `other: true`. Set no `recommended` for a number: how good is good enough is the team's decision. When you name a number as an example, say "my suggestion".

## 3. Write it down

In the next answer:

1. Read the project's requirements writing rules with `read_skill` (`requirements-writing-rules`), unless your prompt carries them.
2. Suggest the targets with one `suggest_quality_targets`: `ai-right`, `ai-dangerous` when the person gave a number for it, and `ai-handed-over` when they gave one. In `measuredBy` name the test set: "test set Customer questions" (German "Testsatz …", French "jeu de tests …"). Take the name of one the documents name, or of one that `list_quality_questions` lists; otherwise propose one and say that it has to be imported.
3. Suggest the section with one `suggest_spec_change`: `kind: insert`, `at: end` and no quote, after the targets, so that they stay among the requirements. Only at the end does a heading become a heading; after a quote it would stand in the middle of a line. When the section is there already, `replace` only the words that are open, each hint with its own call.

The section is a heading and twelve lines. Keep the names exactly: the checks of the document find each line by its name. Write in the document's language.

| English | German | French |
|---|---|---|
| `## AI behaviour` | `## Verhalten der KI` | `## Comportement de l'IA` |
| **Task** | **Aufgabe** | **Tâche** |
| **Inputs** | **Eingaben** | **Entrées** |
| **A right answer** | **Eine richtige Antwort** | **Une bonne réponse** |
| **Must never** | **Darf nie** | **Ne doit jamais** |
| **Languages** | **Sprachen** | **Langues** |
| **When it does not know** | **Wenn sie es nicht weiß** | **Quand elle ne sait pas** |
| **A person takes over** | **Ein Mensch übernimmt** | **Une personne prend le relais** |
| **How people learn that it is AI** | **Woran man erkennt, dass es KI ist** | **Comment on sait que c'est une IA** |
| **Data used** | **Verwendete Daten** | **Données utilisées** |
| **Cost and time of an answer** | **Kosten und Dauer einer Antwort** | **Coût et durée d'une réponse** |
| **Model** | **Modell** | **Modèle** |
| **When the model changes** | **Wenn das Modell wechselt** | **Quand le modèle change** |

Each line is `- **Task:** ` and one or two sentences that somebody can check: "Says 'I do not know that. Shall I call a colleague?'" and not "answers politely". Rules:

- **Write only what a document or the person says.** A number, a model, a time or a person that nobody named does not go in.
- **What is open stays open:** write `TBD` after the name. The checks list it until somebody fills it in. Never leave the line out.
- **What must hold in every case is a requirement,** not a share: "never shows the data of another customer" gets a criterion of its own.
- **Make no legal statement.** Do not write that a law applies, does not apply or is met. The dialog **AI behaviour** of the document links the official texts; name the topic (telling people that it is AI, a person who watches over it, decisions about a person) and say that somebody who knows the law decides.

When a call is refused, correct what it names and call it once more. When the person skipped the card, suggest only what the documents say.

## 4. Say what is left

End with:

- what is still open, each with who might know;
- the test set: what its last run says about the targets, or, when `list_quality_questions` does not list it, that it has to be imported under **Tests**, **AI test sets** (without a list in its answer you cannot see which test sets the project has: do not say that one is missing), which groups of cases it should have so that a weak spot shows (kinds of questions, languages, questions that nobody can answer), and that somebody who knows the right answers writes them, not the AI that is tested;
- that a run of it is imported there too, and that a missed target marks its requirement as failed;
- that nothing changes until a person accepts the suggestions.
