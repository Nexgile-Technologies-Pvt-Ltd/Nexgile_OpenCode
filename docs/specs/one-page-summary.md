# One-page summary

People who decide read one page. The **one-page summary** says what a product is, for whom, why now, what is in it and what is not, when,
what it costs, what is not decided yet and what can go wrong: always the same eight parts, at most 350 words. Behind each statement stands
where it comes from. The agent writes it from the pages, phases and decisions of the project, and it stays a draft until a person says
that it is right.

It can be switched off with `specs.one_page_summaries`: then nothing new is made, and
the summaries that are there stay pages like any other.

## Make one

Choose **One-page summary** in the menu of

- the product overview, for the whole product;
- a folder of the specification, for what is in it;
- a spec, for this one change.

**Share** in the bar of a spec and of the product overview offers it too, because whoever has to show a page to somebody who decides looks
there first.

The press is the question: the agent begins at once, in a new chat beside the page. It answers with a card: press **Create**, and the page
is there, beside what it is about. While there is a summary already, the entry opens it. To say more, such as "for the board", write your
words in the agent's box first: then the request waits there with them until you send it.

| Part | What it says |
| --- | --- |
| What and for whom | one or two sentences |
| Why now | what happens today without it |
| What is in | at most five things that a person can do afterwards |
| What is not in | what somebody would expect and does not get |
| When | the days of the phases and releases |
| What it costs or needs | only what a page says |
| Open decisions | what is open, and who decides it |
| Biggest risk | the one thing that could stop it |

- **Nothing is invented.** The server holds each statement against the sources that it names: a number or a day that stands in none of them
  is refused, and so is a statement without a source. What no page says reads **Not decided yet**, and the agent asks one question about it.
- **When two pages disagree**, for example about the day of the go-live, the page names both with both sources.
- It is written in the [language of the project](templates.md), also when the pages are in another one.
- A page that you may not open is no source of your summary. One that others may not open keeps the summary from them too
  ([restricted sources](restricted-sources.md)).

## Say that it is right

The page is an ordinary product document: change what you like. The bar above it says **Draft**, from how many pages it was made and when it
was last compared with them. Behind each statement stand small links to its sources, which a press opens, and **What this page was made from** in the panel beside
it lists them all, with a sign at those that are newer.

**This is right** takes the draft away and names you and the day. It holds for the text that you saw: with the next change of the text the
page is a draft again. When a source changed meanwhile, you are asked first. **Make it a draft again** in the menu takes it back.

## Keep it up to date

When a page, a phase or a decision that the summary rests on changes, the panel beside it says so, with the names: "2 sources changed".
**Bring it up to date**, there or in the menu, lets the agent compare. It suggests only what is different, part by part, and nothing of the text changes
before you accept it. **Not now** works as at the [other alerts](checks.md#alerts-beside-a-page). The page is also in **Waits for you** of
whoever looks after it. A source that the text does not name any more does not matter to it.

While a summary is open, the tab **Agent** offers **Shorter** and **For the board** too: both suggest a text in the same way.

## Send it

**Share** stands in the bar for whoever may share it: the person you choose gets a message with the link. While the page is a draft, its
reader sees that too.

**PDF**, in the bar or in the menu, makes a file of exactly one page: Letter where your browser says that you print on it, as in the United States, else A4. **Download
as Word or PDF** in the menu asks for the paper, and **Copy as text** is for an email. While the page is a draft
the file says so in its header. A text that you made longer than one page holds is not cut: the file is refused, and you shorten the text or
take the usual file ([Word files and PDFs](word-and-pdf.md#making-one)).

## Who may do what

| | Needs |
| --- | --- |
| Read, download, copy | who may read the project |
| Make one | who may make documents in the project |
| Bring it up to date | who may suggest changes |
| Say that it is right | who may edit documents |

People who have only [a part of the project](areas.md) and guests cannot have one made, since it would leave out what they do not see.

## The API

- `GET /api/v1/orgs/:orgId/spec-projects/:projectId/one-page-summaries`: the summaries of a project, the page that the one of the product is
  about (`overviewId`), and whether you may have one made.
- `GET /api/v1/orgs/:orgId/documents/:documentId/one-page-summary`: what a page is about, its sources with whether each is another one now
  (`same`, `changed`, `gone`), how many of them you may not open, and who said that it is right.
- `PUT` on the same address with `{ right, seen }`: says that it is right, or takes that back. `seen` is what the answer above had: when the
  text or a source is another one by now, the answer is 409 `stale`.

The agent of a chat has [`propose_summary`](mcp.md#propose_summary), and works by the built-in skill
[One-page summary](skills.md#one-page-summary), which every project can change.
