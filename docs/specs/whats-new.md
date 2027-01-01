# What is new in Specs

Specs now writes requirements that are deep enough to build from, for a whole product, from one approval. You still decide what counts:
everything that an agent writes is a proposal until a person takes it over. This page shows what you can do now, and what happens to
the projects that you have. Companies, people and numbers in the pictures are made up.

| What you may have seen before | How it is now |
| --- | --- |
| A page with three short criteria | Each requirement has a story, and numbered criteria for the normal way, the rights, the errors, the limits and what happens when something is done twice |
| One area of the product after the other, each in a chat | One page that starts the whole product, with a tree, a price and one button |
| A long request that stopped after three minutes | The agent writes on for up to an hour, and every finished page is kept |
| "All workspaces are busy" | Your request waits in line and begins by itself |
| A new value on one page and the old one on eight others | One press changes it everywhere |
| Sixty pages to accept, one by one | One press takes over all that have no flag, and one press takes it back |

## Write down the whole product

Connect the code, add your documents, or describe what you want to build. Then open **Write down what the product does** on the project's
home. The page says what it can read and what is missing, and asks only what it cannot know: what to leave out, and what it may cost.

![The page "Write down what the product does" of a made-up shop: what it reads, with a repository and two documents ticked, what it may cost, and the button that starts it](assets/whats-new-start.webp)

The agents read everything first and show **one tree of the product**: its features, what is below each, what was found for them in the code and
in the documents, and about how long it will take and what it will cost. You move, rename or leave out what you like, and press one button. Then you can close
the page. While the agents write, you see who writes what, and you can read each page as it grows.

![The tree of the product before the start: features with what is below them, the sources of each, the pages that will be written, and what they will take and cost](assets/whats-new-tree.webp)

## Requirements in full depth

A feature has one page. Each requirement on it says for whom it is and why, and then in numbered criteria what must hold. Behind the
criteria stands a list of cases: the normal way, who may do it, wrong and empty input, the same thing twice, limits, time and more. A case that does not
apply says why. A second agent looks for what is missing before you read the page, and closes the gaps that your sources can close.

![A page of requirements with the panel Depth beside it: how many requirements and criteria the page has, and for one requirement each case with the criterion that answers it](assets/page-depth.webp)

- **The sentence leads to its source.** Press the number of a rule to see the place in the code or in the document that it comes from.
- **A flag stands where something is wrong.** It says **Contradicts**, **Missing**, **Unclear**, **Written twice** or **Differs**, with the words of
  both sides. You decide; the agent never does.
- **What goes further than its source says so.** Agents also write what follows from your sources and does not stand in them. Such a sentence is marked
  as concluded; press it to see why, and choose **Confirm** or **It looks wrong**. Not every one is found, so read a page before you build from it.
- **What nobody knows is a question** with answers to choose from. Your answer becomes a criterion.

## Take over what is clear, decide what is not

**Take over** lists all pages that wait, first the ones with a flag. Read them, change a sentence, leave a requirement out. **Accept all without a flag** takes
over the rest with one press. If that was too fast, **Undo** takes it back for a day.

![The page Take over: two pages with a flag that wait for a decision, and below them the pages without a flag with the button that accepts them all](assets/whats-new-take-over.webp)

At the end there is **a report**: what is written, what the documents and the code say differently, what nobody could answer, and what comes next. The
most costly line stands first. Every number is counted when you open it, so it is right tomorrow as well.

![The report of a run: the first sentence says how many lines need a decision, and each line has its sources and one button](assets/whats-new-report.webp)

## One change, everywhere

When a meeting or a person changes a value, a name or a rule, the program finds the other places that still say the old one: pages, tests, work items,
terms and code. An agent says which of them mean the same. Look at the list and press **Change all**. It can be taken back for 90 days: in the first week beside the page, later from **What happened**.

![The tab "A value changed" beside a page: the limit is 10,000 euros and no longer 5,000, and the list names the other places with their sentences, ticked where they mean the same](assets/whats-new-value.webp)

## See the product at a glance

**Features** is one calm list. Each line says how many requirements and criteria a feature has, how complete it is, how far the work is and what waits for a decision.

![The Features page of a made-up shop: one line for each feature with its requirements, its work, its flags and how complete it is](assets/features-in-depth.webp)

**Designs** shows the parts of the system on a map, with the features on them. Press a feature to see where it lives, or a part to see what it carries.

![The map of a made-up shop with its features: one feature is pressed, so the parts it lives on stay strong and the others step back](assets/features-on-the-map.webp)

## Nothing ends in a dead end

- **Your request waits in line** when all workspaces are busy. It shows its place and about when it begins. You can close the page.
- **Choose one word instead of the name of a model:** **Recommended**, **Strong** or **Quick**, with about what it costs.
- **Long work goes on** when a server or the AI model fails for a while. What is written stays.

![The card in a chat that says that the request waits in line at place 2, how many workspaces are busy, and about when it begins](assets/whats-new-line.webp)

## Smaller things

- **One search with a tab for each kind.** It also finds words inside files and in the messages of Feedback.
- **The next and the previous** message, open point and work item are one press away; you need not go back to the list.
- **The work that is already done** can be read from the history of the code. It is marked as past work and is in no number of today.
- **Tickets and change requests** are compared with every rule, so that a rule can say who asked for it.
- **A picture or notes** become a criterion for each field, button and state, after you looked at the list.
- **Get started** asks one question at a time.
- **Ask several**, beside the button that sends a question, lets two to four models answer it and judge each other. One answer is left, with what
  they do not agree on and what can go wrong. It is for a question whose answer is dear to change, needs two models in your organisation, and says what it
  costs before you ask.

## What happens to your projects

**Nothing in them is changed.** Every page, comment, link and bookmark is as it was. The new ways are offered where you work, one at a time:

| What you have | What happens |
| --- | --- |
| Pages with rules of one line | They stay valid. **Bring this page to the new form** on a page lets the agent propose a story and criteria. The numbers of your rules stay |
| Pages without criteria, or with cases that nobody looked at | They say so in the list of features. **Let the agent check the cases** and **Let the agent fill the gaps** add what is missing, as suggestions |
| A feature with a page and a change of the same name | Both stay. You are offered to join them |
| Proposals and suggestions that wait | They wait as before. You accept or reject each one |
| A chat that is open | It goes on. Its next answer uses the new ways |
| A long run that is at work | It ends in the way in which it began. The next one begins with the tree |
| Templates that your team changed | They are yours and stay. New pages have the new form when the template has it |
| What you spend | Reading and asking costs what it did. A request to write costs more, because more is written. The page says about how much before it starts, and the limits of your organisation hold as before |

## Who can do this

Everybody who may open the project sees the pages, the flags and the numbers. Who may edit takes over pages and starts a run. What a run may
cost is for the owners and admins of the project. An owner or admin of the organisation says what agents may spend in a day, under **Settings**, **AI**.
Without a connection to an AI model everything can be read and written by hand; what an agent would do is not offered.
