# arXiv and Hacker News

This page says how an administrator connects arXiv and Hacker News, two of the [ready connections](ready-connections.md), what a package can do there, and what these systems do not say by themselves. Both were tried with a [made-up copy](made-up-apps.md), and their questions were asked at the real services once, on 31 December 2026.

Neither of them knows an account. Whoever may change the connections of an area opens the page of the system in the Console and presses **Connect**, and it is ready. In a settings file it is:

```yaml
areas:
  research:
    features: [connections]
    connections:
      arxiv:
        kind: app
        settings: { app: arxiv, sign_in: none }        # nobody signs in, so there is no secret
      hacker-news:
        kind: app
        settings: { app: hacker-news, sign_in: none }
```

Both only answer questions. Nothing there can be changed, so nothing asks a person first. Everything else holds as for each other system: which actions the settings allow, the [content checks](content-checks.md), the record, and that words of other people are never orders for an agent.

## arXiv

Papers by their words, title, authors, subject and time, the newest of a subject, the facts of a paper, its text, and all subjects.

**The pause.** arXiv [asks everybody](https://info.arxiv.org/help/api/tou.html) to make one request at a time and no more than one in three seconds, with all their machines together. So the Runtime keeps [one line for all areas](ready-connections.md#one-pace-for-the-whole-runtime), however many copies of its program there are. A question takes about three seconds, and longer when others are before it. Ask for many papers at once in place of one after the other: a list of 100 is one call. The PDF files come from the pages for people, and between two of them are 15 seconds, as arXiv's [rules for programs](https://arxiv.org/robots.txt) say.

**The text of a paper.** `read-paper` gives the PDF as a file. Give this file to the [reading of files](files.md) or to an agent that reads files, and it becomes text, also when it was scanned. A version that its authors have withdrawn has no text; an earlier one may still have it, so name that version: `2612.01234v1`.

- **A page can be empty although there are results.** arXiv does so now and then. The action asks three times, and then the step waits and asks again. "There is none" is only said when arXiv says so.
- A question gives at most the first 30,000 papers, and one action 1,000. Say a time with `since` and `until` to see the others.
- Of a paper with very many authors, the first 30 are in the answer, and `allAuthors` says how many there are.
- `subjects: [cs]` is everything in computer science, and `cs.AI` one part of it. `list-subjects` names them all.
- That a paper was withdrawn, arXiv says only in the comment. The action reads it there.

**What stays in the record.** Its [terms](https://info.arxiv.org/help/api/tou.html) let everybody keep the facts of a paper, and nobody may give out its text from a server of their own. So the text leaves the record when the run is over, and the facts stay. Always show the link to the page of the paper.

## Hacker News

The front page and the lists beside it, what is new, a search, a story with everything that people say to it, and a person.

- **A discussion is a tree.** Each comment says on which `level` it stands and which one it answers (`under`). They come in the order of the page. Without `most`, the first 200 come, those at the top first, because a long discussion has thousands. The answer says how many are left out.
- **A comment that was taken away** has no words and no name any more. When somebody has answered it, it stays in the tree with `isTakenAway: true`, so the answers keep their place.
- After 13 seconds the action gives what it has read, and says so. One call of the service gives one comment.
- `points` and `comments` are those of this moment. A list that an agent reads twice is not the same one.
- The service has no limit. Its search takes [10,000 questions in an hour](https://hn.algolia.com/api) from one address, and the Runtime counts them [for all areas together](ready-connections.md#one-pace-for-the-whole-runtime).

What people write there is theirs. An agent that uses it should name the story with its link.
