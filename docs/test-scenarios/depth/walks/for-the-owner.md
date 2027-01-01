# What Specs can do since the plan "Specs in full depth"

For the owner, to be read in five minutes. The plan (issue #2219) ran from 30 December 2026 to 31 December 2026. All pictures show the running
product with made-up companies, people and numbers. The whole list, with a line and a picture for each of the 159 functions, is in
[all-functions.md](all-functions.md).

## In one table

| Of the 159 functions that the thirteen videos show | 30 December 2026 | 31 December 2026 |
| --- | --- | --- |
| Work | 127 | 157 |
| Work in part | 27 | 0 |
| Were missing | 5 | 0 |
| Are built and wait for your decision | 0 | 2 |

| Measured with real models, on made-up products | 30 December | 31 December | Target |
| --- | --- | --- | --- |
| Criteria for each requirement, two whole products | 2.5 | 10.6 | 8 |
| Criteria that say what happens when something fails or a limit is reached | 15.9 % | 27.6 % | 20 % |
| Planted mistakes that the agent notices by itself | 20 of 40 | 35 of 39 | 9 of 10 |
| Cases of a requirement that are answered or asked about | 41.5 % | 71.9 % | 95 % |
| Pages with the same name | 18 | 0 | 0 |
| A new product, from the brief to all of its pages | not possible | 43 minutes, 3.14 dollars | 90 minutes, 15 dollars |

How the measuring works, and what was helped by hand, stands in [measured.md](measured.md).

## Ten things to look at

1. **One approval, and the whole product is written.** The agent proposes a numbered tree of features, says what each will cost and what it
   left out and why. After one press it writes every page, several at the same time, also while nobody is there.

   ![A new product is being written: two helpers at work, the pages that are ready, the questions that can wait](https://raw.githubusercontent.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/pictures/WLK-6/001.webp)
2. **A requirement in full depth.** Each one says who wants what and why, the normal way, what happens when something fails, what an empty
   page shows, and the limits. Beside the page stand the cases that nobody answered yet.

   ![The page of one feature with its story, its words and its numbered criteria](https://raw.githubusercontent.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/pictures/WLK-6/005.webp)
3. **What disagrees stands at its sentence.** Where the handbook, a meeting and the code say different things, the page shows the words of
   both, asks one question, and one press decides it.

   ![A page with the sentences that contradict a source marked, and the conversation about one of them beside it](https://raw.githubusercontent.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/pictures/WLK-6/043.webp)
4. **The report at the end of a run.** What was written, what differs, what was left out, and what comes next with its price. It goes out as
   a Word file.

   ![The report: what documents and code say differently, what was written, what is missing](https://raw.githubusercontent.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/pictures/WLK-6/004.webp)
5. **Designs for the whole product.** What runs, what is shared, and one page for each feature that says how it works inside. What nobody
   decided stands first.

   ![The design of one feature, with what is not settled first and the places in the code](https://raw.githubusercontent.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/pictures/WLK-6/008.webp)
6. **The work that is already done.** Finished pull requests and tickets become finished items by phase, so that a new project does not
   begin empty.

   ![93 pieces of finished work as 64 items in three phases](https://raw.githubusercontent.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/pictures/WLK-6/002.webp)
7. **A new value, everywhere.** One number changes in a meeting. The product names every other place that means the same, also in the
   designs and the tests, and one press changes them.

   ![A limit was changed on one page, and four other places with it, with a way back](https://raw.githubusercontent.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/pictures/WLK-6/013.webp)
8. **One press to take over what an answer wrote.** Pages without an open question go in together, and can be taken back for a day.

   ![28 pages: 13 are being taken over, 11 wait with their open question](https://raw.githubusercontent.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/pictures/WLK-6/011.webp)
9. **From an item to a pull request.** An item gets a label, an agent builds it, a second one checks it, and a person merges.

   ![An item whose four conditions were tried in the application, with the recording and the pull request](https://raw.githubusercontent.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/pictures/WLK-6/058.webp)
10. **An old system in plain words.** The rules of an old program as sentences, each with its place in the code, graded by the people who
    know the business, also in Excel.

    ![One rule of an old program beside its line of code, with five answers and how sure the count is](https://raw.githubusercontent.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/pictures/WLK-6/088.webp)

## What is not as good as its target

- **Cases (71.9 %, target 95 %).** The normal way is always there. What is missing most is what somebody without the right sees, which
  fields and buttons there are, and dates and languages. For half of these the page gives a reason. After the repairs of the last evening
  one of the two products was written and counted again: 77.7 %. Most of what is missing there cannot come up at all, such as who is refused
  a file that the product sends by itself at night. Without these it is about 92 %.
- **Sentences without a source (18.5 % read like facts, target 2 %).** The agent goes further than a short brief does. Beside most of these
  sentences the page says that the agent concluded them; beside these it does not. Since the last evening the agent looks at each sentence
  that names a source once more and marks what goes further: on a small product it left 15 % without a mark instead of 34 %.
- **Planted mistakes (35 of 39).** One short of the target. One of the two products was written and counted again before midnight: 15 of 20.
  What made the agent miss those five was looked for and repaired; it was not counted again after that ([measured.md](measured.md)).
- **A search on the web by words** depends on the search page that is set. The one we use asked for a person in our tests. The agent then
  says that it could not search. A page whose address somebody gives it is read and named. Another search page can be set with
  `SPECS_WEB_SEARCH_URL`.

## What you decided on 1 January 2027

1. **On for everybody** (issue #2287): every organisation has the first eight things above with the next release. Three numbers miss their target, as above; the work on
   them goes on.
2. **Several models answer one question and judge each other** (function 32): on for everybody. In ten questions with a planted risk it was better than one model
   alone in seven, the same in three and worse in none, for about 4 cents and two and a half minutes a question. The ten pairs of answers are in
   a comment of issue #2282.
3. **A list of actions in all systems** (function 31): the agent proposes changes in Jira, Confluence and GitHub, and a person approves each one before it is
   written. First for two weeks in your own organisation. Whoever runs your servers opens it there after the release, with
   [one command](../../../specs/outside-actions-decision.md#how-it-is-opened).

## What is still yours

**Recordings, forwarded mail, threads, folders and meetings that arrive by themselves** (functions 26 and 27). Built, and walked with
made-up services. Each is switched off until you tried it once with a real account; the page **Connections to other systems** leads
through each try (issue #1104).
