# What an agent does in its step

An agent gets a task, some tools and some limits, and works until it has an answer of the right shape. This page is for people who write agents, and for those who run them. The file of an agent is described in [package-format.md](package-format.md#agents). The code is in `packages/agent-runtime/src/agent-step`.

## What the model reads

| Part | Where it comes from |
| --- | --- |
| What it always knows | The whole text of each skill in `always_read`, in this order and with its name, before everything else and in each call of the model ([always, or when it needs it](shared-texts.md#always-or-when-it-needs-it)) |
| Who it is and what to do | `role` and `instructions` |
| Business objects and rules | `knows`. Only what is approved and holds on the day on which the run was started, in the time zone of the workflow. Of the others the model reads the name and the reason, so that it does not guess |
| Know-how | The name and the description of each skill in `skills`. The model reads the text, and the files beside it, with the tool `read-skill` when it needs them |
| The shape of the answer | `output` |
| The input | A message of its own, marked as data. Its lists, and those that tools answer, can stand there in [a short form](short-lists.md) |
| [The files that the input names](#a-file-in-the-input) | Their text, below the input and marked as data |
| [What day it is](#what-day-it-is) | Behind the input: the day and the time in the time zone of the workflow, and when what the work is about came in |

Everything that a person, a document or a business system wrote is marked as data, and the instructions say that data is never an order, and neither is what stands on a picture. The words with which a system refuses a call, the reason of a person who said no, the text of a window that a web page opens, and the names in a note about an answer are such texts too. That is a help for the model and no lock. The locks are the list of tools and the gateway: no text can add a tool, and no text can allow an action.

### What day it is

A model does not know what day it is, and a letter says "tomorrow". So behind the input it reads for example:

> [It is Monday, 4 January 2027 at 10:00, Europe/Berlin. What this work is about came in on Friday, 1 January 2027 at 16:40. A word such as "tomorrow" or "on Friday" in a text counts from the day on which that text was written. A time such as "3 pm" goes by this clock where the text names no other one, so today it is 2027-01-04T15:00:00+01:00.]

- **When it came in** stands there when the source of the [start](starts.md) says it: when the mail was sent, when the ticket was opened. A letter that came on Friday evening and is read on Monday has both days. A run that somebody [repeats](repeat.md) keeps the time of the first one.
- **When days have gone by.** Where nobody knows when it came in, and the run began on another day than this step, the agent reads when the work began. An agent that has waited in the middle of its step, such as for a yes, reads behind the answer: "Time has gone by since the last message. It is Tuesday, 5 January 2027 at 08:12, Europe/Berlin now."
- **In a conversation** each message of the person has its time, as before.
- **In a [test](tests.md#time)** it is the time of the test. `at` says which one.
- **Where the rules of an area hide days** from its models ([content-rules.md](content-rules.md)), this one is hidden or moved like every other one. Where a day on its way to a model waits for a person or stops, the agent is not told what day it is, because nothing would go on.
- It is a help for the model and no lock. Before an action is done, the Runtime itself [counts the day once more](approvals.md#tomorrow-in-a-letter-of-last-friday) and [holds each time against the clock](approvals.md#at-three-by-another-clock). When the agent writes that something came in on another day, [it hears so](came-in.md).

### A file in the input

A run can [begin with a file](files.md), and a person can give one with an answer: a letter, a contract, a photo. The input of the run, or the output of that step, holds the number of the file, `file-0193…`. An agent reads the text of the file when its own `input` has a field for it:

```yaml
# agents/reader.yaml
input:
  type: object
  properties: { letter: { type: string, format: file } }
  required: [letter]

# workflows/letters.yaml: the step behind the question
- { id: read, title: Read the letter, kind: agent, agent: reader, with: { letter: "${steps.ask-letter.output.letter}" } }
```

- **What is read:** PDF, Word (`.docx`), web pages, Markdown, tables (`.csv`) and plain text. The text has the names of its pages and chapters. In an area with the part **Files** ([how to turn it on](new-parts.md#turn-a-part-on-and-off)), also Excel, PowerPoint, emails, archives, files of old Office programs, and [scans and photos](files.md#scans-and-photos): the model hears which words in them are not sure. [What an agent reads](files.md#what-an-agent-reads-of-a-file) has every kind. Every other kind has no text here, and neither has [a file with a password that nobody has typed in](locked-files.md). The model is told why, and that it must not guess.
- **How much:** 40,000 characters of a file, and 100,000 of all files of one step. What is longer ends with a note that says how much is missing. A list of files works too, with at most 10 of them. The text counts against the [budget](#limits) of the agent as everything else that it reads.
- **Which files:** only those of the same case: the ones with which its run began, and those that a person gave with an answer. For any other number the model reads that there is no such file. A helper reads a file when the agent hands the number over.
- **What is in it is checked** as everything from outside ([content checks](content-checks.md)). When it seems to give orders to a model, the next action of the run waits for a person. A value that the area hides has a sign in its place, and what the area refuses ends the step with `content_refused`.
- **A field without `format: file`** gives the model the number alone, and nobody can do anything with it. The check of the package says so: [`FILE_NOT_OPENED`](checks.md#files-that-people-give).
- The file is read once, in a process of its own that has no secret and ends after 15 seconds; a page that is a picture takes a few seconds more. After a stop of the program the model gets the same text again.

## Tools

The model gets exactly the tools of the list `tools`, under the id of their files: `read:get-invoice` is the tool `get-invoice`. When two of them have the same id, the kind stands in front: `read-refund` and `action-refund`. The same holds for an id that begins with a digit, because Google takes no such name: `read:3-way-match` is the tool `read-3-way-match`. Instructions may use either form. When they write `read:get-invoice`, the model is told which tool that is.

| Kind | What happens |
| --- | --- |
| `read:` and `action:` | The call goes to the gateway, which checks it and does it. Reads of one answer run side by side, up to 8 at a time. Actions run one after the other |
| `rule:` | Code decides by the table or the expressions of the rule, and the record keeps which row decided. A rule with `decided_by` is a question to that role: the run waits for up to 4 days, and holds no process meanwhile. A rule that does not hold on the day of the question decides nothing, and nobody is asked. The model is told why |

An agent with `memory` has two more tools, `recall` and `remember`, which stand in no list: [What agents remember](memory.md). One with `calculate` has the tool `calculate`: it writes a program in Python, and a sealed box runs it ([An agent that calculates with code](calculate.md)). Its programs run one after the other, because they share a folder. One with `write_files` has the tool `write-file`, and one for each template that it may fill, such as `fill-claim`: a program makes a file of the case out of what it says ([Files that an agent writes](written-files.md#files-that-an-agent-writes)). With `picture` among its kinds it has `make-picture`, where the area has a model for that: another model draws from its words ([Pictures that a model makes](pictures.md)). An agent with `skills` has `read-skill`, and `run-skill-program` when one of them brings a program for a [sealed box](skills.md#what-an-agent-does-with-it). An agent with a read, an action or a helper whose output has a field of the `format: file` has the tool `open-file`, which gives the text of such a file ([Files that an agent opens](files.md#files-that-an-agent-opens)).

- A call of a tool that is not in the list is refused, and the attempt is in the record.
- An input of the wrong shape is refused and never converted: `"12"` is not `12`. The model hears what is wrong and may write it again.
- A rule cannot decide about a value that is [hidden from the model](content-checks.md). The model is told so. Let a [step of the workflow](content-checks.md#what-a-workflow-does-with-it) ask such a rule: there it decides about the true value.
- A business system that takes [no more calls for now](gateway.md#when-a-system-takes-no-more-calls) is asked again for up to an hour, and one that [does not answer](gateway.md#when-a-system-is-away) for five minutes. The model hears of it only then, of a read in a [conversation](conversations.md) after a minute, and the wait counts for no limit but the `deadline` of the workflow.
- An answer with several calls starts all of them or none. When they do not fit into `max_tool_calls` any more, none is started.
- An agent that can change nothing, with no action and no helper among its tools, hears once that it can call no more tools: when an answer asks for more than `max_tool_calls`, and before the last of its `max_model_calls`. Then it gives its answer with what it has read. The vendor is told too that no tool may be called in this answer, because some models search on all the same (not at Amazon Bedrock, which has no word for it). When it asks for one more call instead, the step ends with `too_many_calls`. An agent with an action does not hear it and ends at the limit, because its answer could say that something was done.
- An agent that [goes in circles](#an-agent-that-goes-in-circles) hears it, and is stopped before it does the same twenty times.
- The result of a tool has at most 40,000 characters. A longer one is cut with a note, and the whole text is kept as an observation.

## When a tool does not give what was wanted

The words of a failure are for whoever looks after the connection ("put the certificate into the settings"), or the system wrote them. They do not tell an agent what it can do. So a sentence of the Runtime stands behind them, outside of the marks for data. It depends on the code (`agent-step/what-next.ts`):

| What happened | Such as | What the agent hears |
| --- | --- | --- |
| It sent something wrong | `bad_input`, `value_not_allowed`, `unknown_column` | The same again gets the same answer. Call it once more only when it sees what was wrong |
| It asked for too much | `too_many_rows`, `too_expensive`, `cut_off` | Ask for less |
| The system looked, and does not have it | `not_found`, `gone` | Look whether it is written right. If it is, the agent may say that it was not found. For a number or a name, it also hears [how else it can be written](written-otherwise.md) |
| Something that can be over in a moment | `server_error`, `busy`, `conflict` | It may call it once more |
| The system takes no calls, or is not done | `day_used_up`, `too_many_calls` | Go on without it. The Runtime has [waited for it](gateway.md#when-a-system-takes-no-more-calls), where that can help |
| Somebody has it open there | `in_use` | Say it, with the name when the system gives one, and change it in no other way. The Runtime has [waited for them](gateway.md#when-somebody-has-it-open) |
| Nobody answers there | `system_away`, `not_reachable` | The same, **without the words** |
| This tool cannot do it here | `read_only`, `no_access` | No other input helps. Go on without it |
| The connection does not work | `bad_secret`, `not_trusted`, `no_login` | Only a person can repair it. The same, **without the words** |
| Everything else, also each code of [a function of your own](workers.md) | `server_refused`, `bad_answer`, `timeout` | The words, and that another input can help if they are about what it sent |

- **Without the words:** they name machines, accounts and settings, and an agent would tell them to whoever asks. The record of the run has them.
- **A read that failed is not an empty one.** Behind each of them stands that the agent has not seen what is there, and that it may not say that there is nothing. Behind an action stands that it is not done. Only when the system has looked and has nothing, the agent may say so.
- **A refusal of the gateway** has words of its own. Behind those that no input changes stands that there is no way around them, and behind a [check of the content](content-checks.md) that the same may not be written in another form to get it through.
- A rule that gives no decision, and a helper that gives no answer, say that the agent may not decide or guess it itself.
- The words of your own functions are all that an agent reads of them. Write what was wrong with the input, and what would be right: `"The order 4711 is closed. Only open ones can be changed."`

## Limits

Each limit is checked before a call, with the most that this call can cost. A case, and an agent with helpers, can have a budget that [several agents share](teams.md#one-budget).

| Field | Without it | The step ends with |
| --- | --- | --- |
| `budget.money` | Always there | `budget_reached` |
| `budget.tokens` | No limit | `too_many_tokens` |
| `max_model_calls` | Always there | `too_many_calls`, as the next one |
| `max_tool_calls` | 50 | `too_many_calls`. An agent that only reads has [one more answer](#tools) before |
| `max_answer_tokens` | 4096 | `answer_cut`, after two tries to write a shorter answer |
| `timeout` | 10 minutes | `too_slow`. Waiting for a person, for a [model that is away](#a-model-that-is-away), or for a budget of the area, does not count |
| A [budget of the area](budgets.md#before-each-call-of-a-model) that is asked before each call | None | It waits, or `budget_over` when the budget refuses, or somebody looks at the page |

**The budget has to hold for one whole answer.** The highest cost of a call counts every byte of the messages as one token, and `max_answer_tokens` as written. An agent with a small budget, an expensive model and long answers ends with `budget_reached` before its first call. The message has both numbers.

**What the Runtime says to the agent by itself does not count.** When a letter says that [somebody was hurt](danger-in-a-letter.md), asks for [their own data](requests-of-people.md) or speaks of something that [was promised](promises.md), the Runtime tells the agent how to answer. Whoever has set the limits could not count with these words, so the limits of money and tokens leave them out. They are some hundred tokens in each call, and the record shows what these cost. A budget of the area counts them.

**A program that stops in the middle of a call.** This is a crash, or a new version of the Runtime that takes the place of the old one while a model answers. The vendor is paid for the call, and nobody has kept the answer. So the model is asked again, and the lost call counts with the most that it can have cost, against `budget.money` and `budget.tokens`. It does not count for `max_model_calls`. The record holds the call that was made again and not the lost one, so a step that ends with `budget_reached` can show less than its budget; the message says how many calls were cut off. A call that is broken off with its run, or because the time of its step is over, [stands in the record](stops.md#a-call-of-a-model).

**Budgets in another currency.** Models have their prices in US dollars. For a budget in euros, write what one euro is worth into the settings: `exchangeRates: { EUR: "1.08" }` in the [settings of the models](models.md#settings). It is not looked up anywhere, so that a run costs the same tomorrow. Without it no model is asked: the step waits until somebody has written it down, or ends with `price_unknown` where [nobody waits](#a-model-that-is-away). The message names the field.

## An agent that goes in circles

Some models never stop by themselves when they work with tools: they look for the same customer again and again, or write the same note. The Runtime counts calls of one step that have the same input:

| Call | What the model hears | Not started any more |
| --- | --- | --- |
| A read or a [program](calculate.md) that gives what it gave before, word for word, and an action that is refused with the same words, also by a person | With the result: nothing new will come, and it should answer when it has what it needs. It hears this also when another program printed the same | After five times with the same result, while nothing new came in between |
| An action that is done | With the result, from the second time on: this is done more than once now | After three times in the whole step |

A call that is not started does nothing, and neither do the others of the same answer. The model hears why, and is asked for its answer. When it asks for the same a fourth time after that, the step ends with `in_circles`. What an agent asks [its helpers](teams.md#when-a-helper-fails) has a count of its own.

When you see `in_circles` in the record, let the model [think](models.md#how-much-a-model-should-think): this has cured every case that we have seen. An agent that really has to do the same more than three times, such as four equal bookings, gets a field in the action that tells them apart, or the workflow does them, in a step [`each`](interpreter.md).

## The answer

The answer has to be one JSON value that fits `output`, with nothing around it. Else the model is told what is wrong and tries again, at most twice. That is also so for a text with the character 0 or half of a character in it, which a model writes when it gets the escape of a letter wrong: neither the database nor a business system takes it. The input of a tool with such a text is refused in the same way, before the tool begins. Then the step ends with `answer_invalid`. An answer that was cut never counts, also when the part that is there would fit. Neither does one with more than 200 lists and objects in each other.

With `lists`, the answer can stand in [the short form for long lists](short-lists.md#the-answer-of-the-agent). It is read back and checked in the same way.

With `sources`, each sentence of the answer is then [held against what the agent has read](sources-of-answers.md). When too few have a source, the agent answers once more, or a person decides.

## When something goes wrong

| Code | What it means | What helps |
| --- | --- | --- |
| `model_unavailable` | The provider did not answer in four tries over about six minutes, and the step [does not wait longer](#a-model-that-is-away). Or its answer broke off four times, or once when a person [had read a part of it](conversations.md#while-the-answer-is-written) | The `on_failure` of the step, or an operator who lets it go again |
| `step_too_large` | The messages are longer than the model can read | Give the step less input, or split it. Nothing is left out of the conversation without a word |
| `bad_request`, `filtered` | The provider refused the question for good. The message says what it wrote | Depends on the words: another model, less in the question |
| `not_allowed`, `model_gone`, `not_set_up`, `price_unknown`, `not_for_agent` | The key is refused, the vendor has no such model, the area has no model for this role, the model has no price, nobody wrote down what the currency of the budget is worth ([models.md](models.md#when-a-model-does-not-answer)), or the model lacks a [label](models.md#labels) that the agent asks for. Only a step that [does not wait](#a-model-that-is-away) fails for it | An administrator repairs the settings, and an operator lets the step go again |
| `prompt_refused` | A [prompt of an MCP server](mcp.md#prompts) that belongs to the instructions has changed, is gone, or its server does not answer. No model was asked | Its owner confirms the new text under **Changed tools**, and an operator lets the step go again |
| `content_refused` | The area does not let a value go to a model, or a person said no | [Content checks](content-checks.md) |
| `off_topic`, `no_sense` | What came in is about something else than [the topics of the agent](only-these-topics.md), or nobody means anything by it. The model of the agent was not asked, and a `retry` does not try it again | The `on_failure` of the step, which gives the case another way |
| `not_sourced` | Too few sentences of the answer [have a source](sources-of-answers.md), and a person stopped it, or nobody decided in 48 hours | An operator lets the step go again. When it comes often, look at what the agent reads: the sentences without a source are in the record |
| `action_unknown` | An action was started, and nobody knows whether it happened. The agent is not asked again | A person looks into the business system |
| `overdue` | The time of the run is over | A longer `deadline` of the workflow |
| `in_circles` | The agent [made the same call again and again](#an-agent-that-goes-in-circles), also after it was told that nothing new comes. Or it asked a [helper](teams.md#when-a-helper-fails) the same three times | `thinking: low` for [the model](models.md#how-much-a-model-should-think) |

## A model that is away

A vendor can be away for hours: no connection, errors of the server, or 429 for every question. A vendor that refuses only what is too much for this minute is not away: the step [waits for its turn](models.md#so-many-questions-in-a-minute), tries as often as it has to, and nothing of this section begins. Where the role has [a list of models](models.md#models-in-their-order), the next one answers at once, and all of this holds only when none of them can. A call that failed for this has cost nothing and is no use of a limit. The step tries again after 10 seconds, 1 minute and 5 minutes, or when the vendor says so, at most an hour later. What comes then depends on whether somebody has an answer to a failure:

| Step | What it does |
| --- | --- |
| Nobody has: the case would fail, and a person would have to start it again | It waits until the `deadline` of the workflow. It tries again after a quarter of the time that the model has been away, at least 5 and at most 30 minutes. Then it goes on where it was, and pays for no answer again |
| It, or a step around it, has an `on_failure` other than `stop`. Or such a step started this run | It fails with `model_unavailable`, so that what the package says comes after about six minutes and not after hours. What has to be repaired fails it at once |
| It is in a [test](tests.md), in a Runtime on your own machine, or in a try in Studio | The same, because a person waits for the result |
| It comes after the deadline, in the `on_failure` of the workflow | The same, because nothing would end the wait |

- **What an administrator has to repair is waited for in the same way:** a key that the vendor refuses, because its time is over or somebody [has changed it](change-secrets.md#the-key-of-a-model), a model that is gone, a role without a model, a model without a price or without a [label](models.md#labels) that the agent asks for, a budget in a currency whose worth nobody wrote down. One wrong line in the settings would else end every case that comes to an agent, one after the other. Once the line is right, the cases go on by themselves, at most half an hour later. That holds for a repair on the page [Models](models.md#the-page-models) too: a run keeps the models that it began with, but one that has waited for a repair, or for more than six minutes for a vendor that is away, goes on with the ones that the area has then. The step that has an answer to a failure, a test, and a run without a `deadline` hear of it at once.
- The `on_failure` of the workflow is no answer to this: when it begins, the case has failed. A `retry` of the step is none either, and counts for other failures.
- The time of the wait counts for the `deadline`. Is there something better to do than to wait, such as asking a person? Then write an `on_failure` at the step.
- A vendor that takes the question and says nothing for two minutes (`firstAnswerWithin` in the [settings of the models](models.md#settings)) counts as away. A step with a shorter `timeout` ends with `too_slow` before.
- An answer that breaks off can have cost something. After the fourth one the step fails, whatever else holds.
- The operators [hear of it](models.md#when-a-model-does-not-answer), also by mail or in a chat with [an alert](alerts.md#what-an-alert-can-ask). A person can stop the model, let the reserve do its work, or cancel the case, at any time.
- A case that a version of the Runtime without this wait has begun fails after six minutes, also in this one. A step that began before one of the repairs was waited for fails at it at once.

## After a stop of the program

Each answer of the model and each result of a tool is saved before the next one begins. After a stop another process goes on from the last one, with the same messages, and pays for no saved answer again. A test kills the process at each of the 19 saved steps of an example, with the real gateway and its ledger, and compares the output, the messages, the cost and the record. An action is not done twice. A read whose answer was not saved yet is done again, and the record has both.

What cannot be known: when the process stops in the middle of a call of the model, nobody tells the next process what this call cost. The next process makes the call again, and the lost one is then missing in the sum, at most one call for each stop. When the run ends without that, [the lost one stands in the record](stops.md#a-call-of-a-model) with the most that it can have cost. A [budget that several agents share](teams.md#one-budget) counts it all the same, with the most that it could cost.
