# The pieces of the Specs screens

Every new screen of Specs is put together from the same few pieces, so that a person who knows one screen knows the others.
Each piece is tested once, for contrast, keyboard, screen readers and phones. This page says when to use which one, and when not.

`/dev/pieces` shows the small ones in all their states, in the light and the dark theme beside each other. The page is only in a
development build (`bun run local:dev --detach --local-db`, then http://localhost:5180/dev/pieces).

## Cards, chips, counters, empty pages and tips

All are in `apps/web/src/specs/components`. A title has at most 60 characters and a sentence 160: a longer one is cut with "…" for
the eye and read out whole, so nobody should have to rely on the end of a long name.

| Piece | Use it | Do not use it |
| --- | --- | --- |
| `AlertCard` | when something is wrong or waits for this person, and there is **one** thing to do about it. `warning`: something does not fit. `question`: an answer is needed. `info`: good to know. `done`: it is finished, go on. At most one quiet way beside it, such as "Not now" | for a request that failed (`SpecsProblemNotice`), for three choices, or for a fact that nobody can act on: write it into the text |
| `KindChip` | to say what kind of problem a finding is: **Contradicts**, **Missing**, **Unclear**, **Written twice**, **Differs**. With `count` it is the number of a kind ("2 contradict"), and none shows nothing | for the state of a page or an item, or for a word of your own: these five words mean the same everywhere |
| `CountChip` | for how many things wait at a place of the menu or the tree. `waiting`: a person has to look. `quiet`: how many there are. Always with the words that a screen reader needs ("3 open flags"). 0 shows nothing | inside a sentence, or for a number that is the point of the screen: write it as text |
| `EmptyWays` | on a page or in a list where nothing is yet: what the place is for in one sentence, the way that is best for most people, and up to three others. A field can take the place of the main way | when a search or a filter finds nothing: say that, and offer to take the filter away |
| `WordTip` with `WordTipButton` | for a word of the product that a new person cannot know. The card is open until the person closes it, for good and in every project; the small (i) beside the heading opens it again. `useWordTip('requirement-page')` joins the two | for help with one button (its words should say it), or for a rule that matters every time: that belongs into the page |

A press on a button of a card or an empty page may give back a promise. Until it is answered the button shows that it is going on, and
no button of the piece can be pressed again. What went wrong is for the page to say.

An `AlertCard` that comes while the page is open gets `appeared`: a screen reader then reads it out once, without interrupting.
