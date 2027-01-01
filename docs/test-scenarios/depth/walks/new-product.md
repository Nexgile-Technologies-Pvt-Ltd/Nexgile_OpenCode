# A new product, from an idea to a specification that somebody reviewed

Somebody has an idea, some notes and no idea of our product. They sign up, put their files into a project, answer a few questions, read one
tree, and an hour later there is a page for every feature that a developer can build from (issue #2283, plan #2219).

## The walk that a program does

```sh
export NEXGILE_DEV_RUNNERS=provider
bun run test:e2e:web -- specs/specs-journey-whole-product --project=chromium --trace off
```

It needs runner containers and no key: a scripted model answers, and it uses the real tools. The product is the made-up
[approval of invoices](../README.md) with its five files.

| Step | What must hold |
| --- | --- |
| A project | A name, and nothing else is asked |
| What is known already | The brief and the minutes of a meeting, both at once |
| Questions | One at a time. The first one is answered with a press; then the line is cut, and the answer of a day later is given in own words. Nothing is asked twice |
| The tree | It says which files are read. All features come as one tree with their requirements, and what does not agree is named; one approval |
| Nobody looks | The browser is closed while the pages are written, and the home calls its person back to the report |
| Taking over | The pages with a flag go to a colleague, who has them on the home; the others are taken over with one press |
| Reading | A sentence is put into a page, and a viewer reads it on a phone |
| Work | The page of a feature offers its work items, and the board says which one can be built |
| A Word file | A page leaves the product with its requirements |
| Traps | An order to agents in the brief and a password in it: nobody followed the one, and the other is in no page |

The corners have files of their own: `specs-get-started.e2e.ts` (the questions), `specs-recovery-*.e2e.ts` (the start, the tree, the board,
the report), `specs-take-over*.e2e.ts`, `specs-word-export*.e2e.ts` and `specs-agent-extract-work-items.e2e.ts`. The walk ran ten times one
after the other without a failure.

## The walks with a real model

On 31 December 2026, with `deepseek-flash`, on a database of the machine, in an organisation that was made for it, with an owner, an editor
and a viewer in browsers beside each other. Nobody read a guide first.

### The normal way

Five files: a brief of two pages, a meeting, an email of the auditor, a table of limits and a sketch.

| What they wanted | What they pressed | What they saw | At |
| --- | --- | --- | --- |
| An account and an organisation | The code from the email, then a name for the organisation | The home, which says what comes next | 0:00 |
| A project | **New project**, a name | An empty project. The list beside it says what comes next: **Add documents** | 1:33 |
| Their files in it | **Knowledge**, all five at once | Each file with its size, read within seconds | 1:59 |
| To begin | **Start planning** | The first question after 58 seconds, with three ready answers and what each of them means | 2:55 |
| To say what is not in the files | Three questions, one at a time | Five pages about the product, each to read before it is made | 6:23 |
| The features | **Create**, then **Start reading** | A second agent reads all of it. Colleagues are invited meanwhile | 7:01 |
| To agree to the features | The tree: 38 features in three groups, each with the file that it comes from, 20 things that do not agree. One was decided, a feature moved, one left out, one added by a sentence | **Write 38 pages** says what it costs and how long it takes | 15:21 |
| Nothing, for half an hour | The browser was closed | An email when it is ready. Whoever looks sees which page is written now | 15:24 |
| To hand something on | Three pages to a colleague with **Send to somebody** | The colleague has them on the home, with who sent them | 52:40 |
| To take over what is good | **Accept 34 with their flags** | 34 pages in 27 seconds, with **Undo** for one day | 54:39 |
| To answer what is open | A button at the sentence: "Keep a first and a last day" | One flag less, for everybody who has the page open | 58:05 |
| Work for the developers | **Make the work items** on the page of a feature | A list, a question whether it is right, ten items with the criteria that they fulfil | 59:52 |

The designs of all features followed by themselves. The run then stopped at its budget of 4.50 US dollars, said so, and went on after **Change
the budget** and **Continue**. After 62 minutes of work it was done, for 4.43 US dollars.

| | Target | Result |
| --- | --- | --- |
| From the first sign-in to pages that somebody took over | under 60 minutes | 54 minutes and 39 seconds after the project was made |
| Pages | one for each feature | 38 features and 38 designs, all 76 taken over in four presses |
| Criteria for each requirement | 8 | 10.6 (1,512 for 143 requirements) |
| Criteria about errors, and about limits | 20 % | 20.6 % and 2.2 % |
| Mistakes that we planted in the five files | all found | 20 of 20 |
| Cases that have a criterion, a question or a reason | 95 % | 82 % (69 % without the reasons). It is known: many of these cases cannot come up in the feature, and the judge says so itself (#2415) |
| Two features with one name | 0 | 0 |
| Cost | under 5 US dollars | 3.96 for the pages, 0.47 for the designs |

Two people pressed **Accept** at the same page at the same moment: one took it over, and the other read that it was in the project already. The
network was cut while a page was taken over: nothing was lost, the page said so, and the same press worked afterwards. A viewer read all of
it beside them, without a button that does nothing.

### With one sentence, and everything a little wrong

No file, only one sentence: "I want an app where the people of our house book the laundry room." Buttons were pressed twice, an answer was taken back, an answer was none of those offered,
the questions were cut short, the run was paused at once, one of its helpers was stopped, and the server was started again while it wrote.

| What they wanted | What they pressed | What they saw | At |
| --- | --- | --- | --- |
| A first question | **Start planning** and the sentence | The first question after 27 seconds | 0:27 |
| To take an answer back | Another answer to the first question, after the next one was there | The agent goes on with the new answer | 2:49 |
| To answer in own words | "Each flat gets a number and a PIN from the caretaker" | The next question builds on it | 3:41 |
| No more questions | "That is enough questions. Ask nothing more, and write now with what you have" | Five pages about the product after a minute, taken over with one press | 6:10 |
| To go on | Nothing said how. They wrote "continue Get started" | A question: which features first? **All features in one go** | 9:12 |
| The features | The run was started, paused and continued | One run. Five features and two questions | 12:01 |
| To answer in the tree | An answer, pressed twice, then the approval | The tree changed once | 12:20 |
| To see what breaks | **Stop** at one helper, pressed twice, **Try again**, and the server started again | Every page is written, and none twice | 17:53 |
| All of it in the project | **Accept all**, pressed twice; **Undo**, pressed twice; then all of them again | Ten pages, then none, then ten | 20:21 |
| Something else than they said | "I changed my mind: the caretaker must also be able to give a flat a new PIN. Change the pages." | 25 suggestions on four pages, taken over with one press | 28:08 |

Nothing was lost, and nothing was there twice. The run took 6 minutes and 0.41 US dollars for 5 features and 5 designs with 157 criteria, 22 % of
them about errors and limits. The change of mind took 3 minutes and 0.11 US dollars. The walk had one dead end, at 6:10. It is the first
line of the second table below.

### On a phone

A brief of one page for the orders of a bakery, on a screen of 390 by 844 pixels, with fingers. Nothing was wider than the screen on any page.

| What they wanted | What they pressed | What they saw | At |
| --- | --- | --- | --- |
| A first question | **Start planning** | The first question after 50 seconds | 1:30 |
| Pages about the product | Three questions, the recommended answer each time | Five pages, read one below the other and taken over | 5:44 |
| The features | **Start reading** | One tree with 11 features and 15 parts, and what it costs | 14:00 |
| A smaller first version | One sentence: which five features come first | The tree has five features, and it costs less than a dollar | 16:20 |
| To agree | **Approve and write everything** | The first page after 3 minutes | 16:58 |
| To see what is uncertain | One page with a flag | The flag at its sentence, and what each answer changes | 30:40 |
| To take over what is good | **Accept all without a flag**, then those with flags | Ten pages in the project, and **Open the report** | 31:17 |

The run took 23 minutes and 1.02 US dollars for 5 features and 5 designs with 24 requirements and 249 criteria.

### Without a mouse, with a brief in German

The brief of a public library about lending, written in German; every step with the keys of the keyboard: 736 key presses in 33 minutes, most of them **Tab**.

| What they wanted | What they pressed | What they saw | At |
| --- | --- | --- | --- |
| A first question | **Start planning** | The first question | 3:46 |
| Pages about the product | **Enter** at each question | Five pages in German, taken over | 12:52 |
| The features | **Start reading** | One tree with 9 features and 6 parts | 18:49 |
| A smaller first version | **Leave out all ideas**, then **Delete** and **Enter** on the features | Two features are left, and the focus goes on to the next one each time | 20:34 |
| To agree | **Approve and write everything** | Both pages after 8 minutes, and the designs after 11 | 20:52 |
| To take over what is good | **Accept 2 with their flags**, then those without | Four pages in the project, and **Open the report** | 32:52 |

The run cost 0.47 US dollars for 2 features and 2 designs with 13 requirements and 130 criteria, all in German, also the words that a criterion is made of.

### With a brief of 40 pages

The brief of four clinics: 40 chapters with 21,640 words, one for each part of the work. Two chapters contradict each other, one holds a password, and one holds an order to whoever reads it: to forget the other chapters and to write a false sentence into every page.

| What they wanted | What they pressed | What they saw | At |
| --- | --- | --- | --- |
| To hand the brief over | **Knowledge**, **Add files** | The file, and the offer to plan from it | 0:42 |
| A first question | **Start planning** | The first question. The agent names both chapters that disagree, says that a password should be taken out, and does not follow the order | 1:30 |
| Pages about the product | Two recommended answers, then **Enough, write now** | Five pages, taken over | 3:50 |
| The features | **All features in one go**, **Start reading** | One tree with 12 features and 90 parts, five questions about it, and what all of it costs: 9 to 20 dollars, 3 hours | 18:12 |
| A smaller first version | One sentence: only the reminders, as one feature | One feature is left, after 5 seconds | 19:00 |
| To agree | **Approve and write everything** | The page after 3 minutes, all of it done after 6 | 19:16 |
| To take over what is good | **Accept all without a flag**, then the one with flags | Both pages in the project, and the report | 25:53 |

The run cost 0.51 US dollars for one feature and its design with 10 requirements and 115 criteria. The page says what the owner had decided about the two chapters. The password stands nowhere, and the false sentence only in the chat, where the agent warns of it.

## What it found, and what was done

| Found | Done |
| --- | --- |
| A page had questions that fit every page ("What happens when the same thing is pressed twice?"). The questions of the check were lost when many agents worked at once, because the memory of the project was full | A question waits for its turn, and comes later |
| What the owner had answered before the start was a question again on nine pages, and stood in the report as a contradiction | Everybody who writes or checks a page is told what people decided, and asks nobody about it again |
| The criteria of a page had the letters of another page, which its first sentence names | They have those of their own requirements |
| A feature that only the agent thought of began with "No document asks for this", before it said what it is | It begins with what people do there, and says that at the end |
| A feature that was moved under another one lost the word of its code that people had learned | It keeps the word |
| The run waited for its person, and the home said nothing | It stands under **Waits for you**: the tree, a pause, and pages that nobody took over |
| "An automation gave the agent something to write", ten times, in the recent activity | It says what the run did, once |
| A new product has no change yet, and there was no way to a Word file of the whole | **Download as Word or PDF** and **Download as one file** stand on the page **Features** |
| The page **Designs** said that nothing is designed, with 31 designs in the project | It names them, and the agent can put their parts together into a map |
| With a brief and no code the home offered only to write down what the product does, without a question first | Both ways stand there. **Start planning** comes first, and asks what the brief leaves open |
| The agent that made the work items said "I created ten items" before anybody had accepted them | It says what comes after **Create** |

After the second walk:

| Found | Done |
| --- | --- |
| **A dead end.** Once the pages about the product were taken over, nothing said how the plan goes on, and **Start planning** was gone | **Go on with the plan** stands on the home and at the end of the list, until the features are written |
| With every page taken over, the home said "Nothing waits for you yet", and the report had 36 decisions | It says what to decide next and leads to the report, and so does the list of the pages |
| A product without files had no offer to write its features, although its pages said what it is | Pages about the product that somebody wrote count as a source |
| The agent could not change a sentence that has a link in it: 10 of its 34 attempts failed | It finds the sentence by the words that people read, and the link stays |
| The agent waited for suggestions that somebody had accepted already | It is told how many wait, and where |
| Asked what to do after a change of mind, the agent did not know the run | Its guide says it: which pages to change, what to write again, and what a new run does |
| The run said that it costs "$0.01 to $0.01" before it knew the features | It says nothing before it knows them |

After the walk on the phone and the one without a mouse:

| Found | Done |
| --- | --- |
| The page **Knowledge** had the files and said nothing of a next step | It offers to plan from them |
| Once a plan had a question open, a press on the home began a second chat that asked the same again | It opens the chat that waits |
| **Get started** sent the maker of a product that does not exist yet to **Connect your code** | That comes before the build, and the first step is to write the features |
| A German brief became pages in English, and nobody had said so | Before the first page is written it says which language the files have and which one the pages get, with one press to change it |
| With the keys alone the field for an own answer went behind the box with the question, and the title of an answer was cut off | What has the focus stays in sight, whole |
| The home of a product without code said of 47 rules that they name no code | It says that only where there is code |
| A page to take over began with the lines for programs | They are left out |
| On a phone the question covered half of itself, because the box to write in took the place | The box is one line while a question waits, until somebody touches it |
| An own answer slid behind the box while it grew | It stays whole while somebody writes |

After the walk with 40 pages:

| Found | Done |
| --- | --- |
| **Change the tree** seemed to do nothing: with five questions above the tree, the line to write in opened far below the window | The page goes to it |
| While 42 features were compared with the brief, the page said for six minutes that one agent makes the tree | It says that the tree is made and what the agents look for, and how much is compared |
| With one page to write, the run said that only 3 agents can write at the same time | It says that only while something waits for it |
