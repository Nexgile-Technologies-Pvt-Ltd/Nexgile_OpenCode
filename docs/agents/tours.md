# Short tours

For everybody who opens a larger part for the first time, and for whoever runs the Runtime or writes a tour. The first time somebody opens such a part of Studio, of the company map or of the Console, a card in a corner offers to show it; in Cowork a line in the empty chat does. The card says one sentence for each step, and a line around a part of the page shows what it is about. A tour never does anything for you: it leads to the button, and the person presses it.

| Tour | Where | For whom | Steps |
| --- | --- | --- | --- |
| **Your first project** | Studio, the first page | Whoever may make a project | 6, from a ready project of the [app store](app-store.md) to a first try |
| **Talk with an agent** | Studio, **Try it** of a project, [the view of the conversation](try-a-draft.md#talk-with-an-agent) | Whoever may change a project | 7 |
| **The map as a graph** | The [company map](../cloud/company-map.md), **Graph** | Everybody who sees an entry | 6, or 5 for whoever does not decide |
| **Ask your company** | The company map, [**Ask**](../cloud/company-map-ask.md) | Whoever may ask a source | up to 5: the line, the questions to begin with, an answer, what was asked before, the sources |
| **Find your way in Cowork** | Cowork, the start page or a workspace | Everybody. It does not come by itself: a line in the empty chat tells of it once | up to 6, for what is on in the organisation; on a phone the menu stands for the side bar |
| **Talk with your agents** | The [pages for employees](work.md) | Everybody who has a role in the area | up to 7, less where there is one agent only |
| **Knowledge bases** | Console, [Knowledge bases](knowledge-bases.md) | Whoever sees them | 6 |
| **Cost and limits** | Console, **Limits** and **Cost** ([budgets](budgets.md)) | Whoever sees the cost | up to 5: the button for a new limit and the one that stops all agents are shown to those who have them |
| **Quality** | Console, [Quality](quality.md) | Whoever sees the scores | up to 5: the tests are shown to operators and auditors |

## For whoever takes one

- **It comes once.** Press **Show me**, **Not now**, or **Do not show this again**: then no other tour comes by itself either. All of them stay under **Help**, on the pages that they are about.
- **Next** and **Back** lead through the steps, also to another page. You can also do what the card says: open the project, choose the agent. The card then goes on by itself.
- **Close it when you like.** Under **Help** it goes on at the step where you left it, also in another browser. When that step stood in a project that you no longer see, it goes on before that.
- On a page that is not on the way the card waits, and **Go on** leads back.
- It never comes over an open window, over words that you are writing, or over something that is not saved. It goes away while a window is open, and is there again afterwards.
- **With the keyboard:** **F8** leads from the page to the card, and from the card to the place that it shows. **Escape** closes the card when the keyboard is in it. A screen reader reads each step out once. The card takes the keyboard only after you pressed something in it or in **Help**.
- When there is nothing yet to show, such as an area without a knowledge base, no tour is offered. **Help** has it, and it says what comes first.

## For whoever runs the Runtime

The tours of the Console are off until an administrator [turns them on on the page **New parts**](new-parts.md#turn-a-part-on-and-off), or the [settings file](runtime.md#new-parts-of-an-area) names them for an area:

```yaml
areas:
  finance:
    features: [tours, chat, knowledge, budgets, quality]
```

A tour shows only what the area has: without `budgets` there is none about limits. Without `tours` there is no **Help**, the browser loads nothing of it, and `my-tours` answers 404. In Studio the switch is [`studio.gaps.lib`](new-parts.md#the-switches-of-studio), and the tour of the conversation also needs `studio.gaps.cht`. The two tours of the company map need `cloud.company_map` and nothing else. The made-up company of an empty map has none.

**What is kept.** For each person and tour: that it was offered, the step at which they left it, the address of that page inside the Console without what stands after the question mark, and whether they want none to come by itself. It is kept in [`person_tours`](database.md#tables) of the Runtime, or in `user_tours` of the platform, for all areas or organisations. Studio, the company map and Cowork share that table: whoever wants no tour to come by itself said so for all of them, and then Cowork does not show its line either. Nobody else sees it, it is in no record, and there is no report of who took which tour. Nothing of it goes from the Runtime to Studio or the other way.

When it cannot be kept, the tour goes on without a word, and is not offered a second time in the same window. When the Runtime cannot say what was seen, nothing is offered, and **Help** still has all of them.

## For whoever writes one

A tour is data: [`tours.ts` of the Console](../../apps/agent-console/src/tours/tours.ts), [`tours.ts` of Studio](../../apps/web/src/studio/tours/tours.ts), [`tours.ts` of the company map](../../apps/web/src/company-map/tours/tours.ts), [`tours.ts` of Cowork](../../apps/web/src/cloud/tours/tours.ts). The code that walks it is in [`packages/ui/src/components/tour`](../../packages/ui/src/components/tour) and knows none of them. Studio, the company map and Cowork put it into the page with [`ShellTours`](../../apps/web/src/studio/tours/ShellTours.tsx), which needs the list, the two lines for Help and the two routes that keep what was seen.

```ts
{
  id: 'budgets',
  title: 'tour.budgets.name',             // keys of texts, never the texts
  about: 'tour.budgets.about',
  needs: 'budgets',                       // who sees it: a name of NEEDS
  pages: {
    limits: { address: 'areas/:area/limits', ready: READ },
    cost: { address: 'areas/:area/cost/*', ready: READ },
  },
  steps: [
    {
      id: 'list', on: 'limits', places: [
        { at: '[data-tour-at="budgets"]', says: 'tour.budgets.list' },
        { at: '[data-tour-at="no-budgets"]', says: 'tour.budgets.none' },
      ],
    },
    { id: 'spent', on: 'cost', places: [{ at: '[data-tour-at="spent"]', says: 'tour.budgets.spent' }] },
  ],
}
```

| Field | Means |
| --- | --- |
| `pages.<name>.address` | The address without the first `/`. `:area` is any part, `*` at the end is any rest. With `?chat=:chat` the query counts too, and `usual` says what stands there when nobody has been there yet |
| `pages.<name>.ready` | What is on the page once it has read everything. Until then the card says that the page is being read, and after ten seconds that it does not show what the tour needs |
| `steps[].places` | Where the step stands: the first one that can be seen counts, with its own sentence. **When none is there on a page that is ready, the step is left out and is not counted.** `isEnd`: there is nothing more to show before the person has done this |
| `steps[].leads` | **Next** presses the place itself, such as the link to the first project of a list, because nobody can know the address of the next page |
| `steps[].needs`, `needs` | The right for one step, or for the whole tour |

1. Write at most seven steps with one or two short sentences each. Say what the person can do with it, not what it is called.
2. Give the part of the page a `data-tour-at` of its own, on something that is small enough to be seen beside the card. In the Console, `data-not-yet` stands on whatever says that the page is still reading or could not: `Waiting`, `KnownPart` and an `ErrorNotice` for a whole page have it.
3. Put the texts into the files for texts: English in Studio, the company map and Cowork; English and German in the Console, where they begin with `tour.` and come with the tour, not with the start.
4. A new name goes into the list of the route (`apps/agent-runtime/src/routes/tours.ts`, `packages/platform-client/src/schemas/studio-tours.ts`, `packages/platform-client/src/schemas/company-map-tours.ts`, `packages/platform-client/src/schemas/cowork-tours.ts`).
5. Add its steps to the table of `apps/agent-console/e2e/tours.e2e.ts` or a test to `apps/web/e2e/studio/tours.e2e.ts` or `apps/web/e2e/company-map-tours.e2e.ts` or `apps/web/e2e/cowork-tour.e2e.ts`. They walk through each tour in the browser, look for the place of every step, and fail when one is missing or lies under the card.

The end of a page needs room, so that its last part can be brought out from under the card. The layouts of the Console, `STUDIO_PAGE` in Studio and the frame of the company map have it. In a layout of your own, the part that scrolls gets `data-tour-room`. The browser tests of Studio's first tour scroll to every button and fail when one stays under the card.

The code is loaded after the page and stays under 8 KB, compressed. Nothing of a tour is taken from the address of the page.
