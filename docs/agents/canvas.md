# A workflow as a picture

The page of a [project](projects.md) in Studio, `/o/<organisation>/studio/projects/<project>`, shows each workflow of the package as a
picture that a person can read who does not know the format: what is done, in which order, within which limit, and where a person decides.
The code is in `apps/web/src/studio/canvas`.

Nothing about the picture is stored. It is computed from the files each time, so the same package gives the same picture for everybody, on
every screen, and moving a box can never make a change in a file.

## What a person sees

- **A step** is a card with an icon, a word for its kind, its title and one sentence about what it does. Each kind has a shape of its own:
  an action, which changes something, has a strong border; so has a step where a person decides.
- **An action** shows its limit and who approves it, and from which amount on.
- **`choose`, `parallel`, `each` and `repeat`** are frames. Each branch is a column with its condition in words. Many branches stand in rows.
- **What happens when a step fails** stands beside the step, with a broken line.
- **A mistake** is a mark at its step with a sentence. Steps that wait for each other are marked as a circle, and everything else is still
  shown. A step of a kind that this version does not know keeps its title and the steps inside it.
- **A step opens** (a click, or Enter) with everything that the file says about it and the lines in the file.

The search finds words in titles, ids and sentences. The address keeps the workflow and the step (`?workflow=refund&step=book`), so a link
shows the same step to somebody else.

Another view can put a word on the steps and more into the open step (`marks` of `WorkflowCanvas`). The [comparison of two versions](versions-page.md)
does: new, changed, moved, deleted.

## The list

The same steps, words and functions as a nested list. It is what a window of less than 800 px shows at first, and so does a browser at a zoom
of 200%. Everybody can choose it, and this browser remembers the choice for wide windows. For a screen reader, both forms are buttons in the
order of the file, and each one says the condition under which it is done.

| Key | In the picture | In the list |
| --- | --- | --- |
| Tab | to the step that was last reached, then on | to the next step |
| Down, Up | the next step, the one before | |
| Right, Left | the next branch, the branch before; to what is done when the step fails, and back | |
| Home, End | the first step, the last | |
| Enter | opens the step | opens and closes the step |
| Esc | closes the step; the focus is on it again | the same |
| `+`, `-` | larger, smaller. Ctrl and the wheel do the same where the pointer is | |

## How it is made

| File | What it does |
| --- | --- |
| `picture.ts` | The file as a tree of steps. It reads the YAML and not the checked model, because a file with a mistake and one from a newer version have to be shown too |
| `size.ts`, `arrange.ts` | How large each box is and where it stands. No text is measured in the page: the lines are counted with widths a little larger than the font has, and longer texts are cut. Steps with `after` are arranged by `@dagrejs/dagre`, all others stand below each other |
| `facts.ts`, `../words.ts` | The sentences: conditions, limits, approvals, times |
| `PictureView.tsx`, `ListView.tsx`, `StepDetails.tsx` | The two forms and the page of a step |
| `../project/check.ts` | What is wrong with the files, for every view of a project |

200 steps are arranged in about 25 ms. `apps/web/e2e/studio/canvas.e2e.ts` prints how long 1, 10, 50 and 200 steps take until they are on the
screen, and how even the picture moves.

## Another view of a project

A view gets the files of the newest version, what they say, what is wrong with them and whether the person may change them
(`ProjectViewProps` of `project/views.ts`). To add one: its name in `PROJECT_VIEWS` of `apps/web/src/studio/paths.ts`, and a line in `VIEWS` of
`project/views.ts` with its word, its icon and its page. Its address is `/o/<organisation>/studio/projects/<project>/<view>`. After a save it
calls `onReload`. When somebody else saves, the page has the newer version as soon as the person comes back to the window.
