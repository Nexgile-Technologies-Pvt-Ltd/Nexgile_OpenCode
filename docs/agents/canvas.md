# A workflow as a picture

The page of a [project](projects.md) in Studio, `/o/<organisation>/studio/projects/<project>`, shows each workflow of the package as a
picture that a person can read who does not know the format: what is done, in which order, within which limit, and where a person decides.
The code is in `apps/web/src/studio/canvas`. The picture itself is in `packages/agent-picture`, because the Console draws runs on it too ([console.md](console.md)).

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

With the switch `studio.gaps.flw`, [notes](notes.md) of the people who build stand beside the steps, and below the picture are the buttons to
[save the project as a file and to take one in](package-as-file.md).

Another view can put a word on the steps and more into the open step (`marks` of `WorkflowCanvas`). The [comparison of two versions](versions-page.md)
does: new, changed, moved, deleted.

## Changing it

Who may change the package changes the workflow on the same page, with forms and without the format. The files stay the truth: a form
changes the lines that it is about, and comments, the order and fields that this version does not know stay as they are. The code is in
`apps/web/src/studio/edit` (the page) and `apps/web/src/studio/form` (the forms).

- **A step** opens with its form. A text is taken over with Enter or when the person leaves the field, a choice at once. Fields that the
  format needs are there from the beginning and say **Missing**; the others are buttons below, such as **Only when**. Nothing that is a
  decision is filled in for the person.
- **A flow of another project** (with the switch `studio.gaps.flw`): a step of the kind **Other workflow** chooses the project, the release and the
  flow, and says what it wants, gets and gives back. [Flows and agents of other packages](other-packages.md#in-studio) has the rest.
- **What a step uses**, such as its action, opens beside it with the arrow behind the choice, and so do the business system and the object
  behind the action. **All parts** lists everything that the project has, and makes more of it.
  With **Ready connections** there, an action, a read or a start comes [from the catalogue of systems](ready-connections.md#choosing-it-in-studio).
- **A new action** asks four questions: what it may change, how much it may do, who has to say yes before, and what happens when it fails. Each
  one is open until a person has answered it, and no answer is filled in. The step can be saved before; the check has a finding for each
  open question that a release cannot do without. The first three answers belong to the action, so they hold for every step that uses it, and
  the page says when there are others.
- **A value of the run**, such as the amount that an earlier step gives, is chosen from the list below a field. Each value stands there with its
  type and the step that gives it, those that fit first. In a sentence and in a condition it is put behind the words that are there. The text
  `${steps.invoice.output.amount}` can be written by hand too.
- **A step with code** has its [script](scripts.md#in-studio) in the form, with hints for its input, what the check finds in each line, and **Try it**
  below it. What was typed is one change when the person leaves the text.
- **Allow it** stands at a step, or at an agent, when no policy allows what it uses. It writes a policy without a condition behind the others.
  A policy that forbids it always is not changed: a person has to do that.
- **A new step** comes with the "+" at its place, or with **Add a step**. In a picture below 60% there is no room for the "+".
- **Move up, Move down, Move to…, Copy, Delete** are at the top of the form. A step that would use a result before it is there does not move,
  and the page names what it uses. Whoever deletes something that others use sees who, and is asked.
- **A step can be pulled** to another place too, with the mouse, or with a finger after a long press; a finger that moves at once scrolls,
  and so does one that is put down while the picture still rolls.
  While a step is held there is a line at each place that takes it, also in another branch and in an empty one, and at the edge the view
  scrolls. A place that would not take the step has no line, and says why when the step is held over it. Letting go there, letting go beside
  the picture and Esc change nothing. It is the same change as **Move to…**, which does it with the keyboard and with a screen reader. When
  somebody else deletes the step meanwhile, the page says so.
- **Another name in the files** is changed everywhere: in expressions, in the tests and in the policies.
- **A step from another project** comes with what it uses there and this project does not have: its action, the object, the business system (its
  name and kind, never its account). The page says what came, and what has the same name here but says something else. Entries of the business
  map come as drafts, because nobody has approved them for this project.
- **Undo and redo** take back the own changes one by one. A place that somebody else has changed since stays as it is.

Each finished change is saved by itself as a version of the project, with a sentence that says what it was. Beside undo stands whether
everything is saved. Without a network the work goes on; what is not saved is kept in this browser and sent as soon as the service answers.
What somebody else saves is on the page after about three seconds. When a person is just writing in a field that somebody else changes, their
words stay, and the page asks whose text it is. When a step or a workflow goes away that is open, the page says so.
When two people change the same place, the page shows both texts and asks, and nothing is saved before that. A key or a password that is new
in a file is asked about before it is saved.

| Key | On a step |
| --- | --- |
| Alt + Up, Alt + Down | moves the step in its list. **Move to…** in its form reaches every other place |
| Delete | deletes the step. Ctrl+Z brings it back |
| Ctrl+C, Ctrl+V | copies the step with what is inside of it, and pastes it behind the step that has the focus, also in another project |
| Ctrl+Z, Ctrl+Shift+Z | undo and redo, anywhere on the page |
| Esc in a field | takes back what was typed since the last change. The next one closes the form |

The state of an entry of the [business map](business-map.md) (draft, approved, retired) is not a field of its form. A person decides it in the
[business map](map-review.md).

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
| `+`, `-` | larger, smaller. Ctrl and the wheel do the same where the pointer is, and two fingers between them | |

## How it is made

| File | What it does |
| --- | --- |
| `picture.ts` | The file as a tree of steps. It reads the YAML and not the checked model, because a file with a mistake and one from a newer version have to be shown too |
| `size.ts`, `arrange.ts` | How large each box is and where it stands. No text is measured in the page: the lines are counted with widths a little larger than the font has, and longer texts are cut. Steps with `after` are arranged by `@dagrejs/dagre`, all others stand below each other |
| `facts.ts`, `../words.ts` | The sentences: conditions, limits, approvals, times |
| `PictureView.tsx`, `ListView.tsx`, `StepDetails.tsx` | The two forms and the page of a step |
| `../notes/model.ts`, `../notes/NoteCards.tsx`, `../notes/use-notes.tsx` | Where a note stands, its card, and its page at the side. The picture is arranged first, and the notes go around it, so a note never moves a step |
| `../edit/EditWorkflows.tsx` | The page for who may change the workflow. The changes are commands of `@nexgile/agent-spec/edit` |
| `../edit/edit-store.ts` | Undo, redo, and a save after each change, on top of the store of the [code editor](code-editor.md) |
| `../edit/FourQuestions.tsx`, `../edit/AllowIt.tsx` | What a step of the kind action is asked, and the policy that a step or an agent needs |
| `../script/ScriptForm.tsx` | The code of a step. `ScriptEditor.tsx` is the editor of the view **Code** beside the picture, and `TryScript.tsx` tries the one step |
| `../form/FieldForm.tsx` | The form of any place of a file, from `@nexgile/agent-spec/forms`. `labels.ts` has the words for its fields, `ValueChoice.tsx` the list of values |
| `../project/check.ts` | What is wrong with the files, for every view of a project |

**After a change of the forms or of the format**, run `apps/web/e2e/studio/by-hand.e2e.ts`. It makes the refund example from an empty project
as a person would, with nothing but what the page offers, and compares the files. `NEXGILE_E2E_ALL_FIELDS=1` makes each thing of the example
with every field of the format as well (about eight minutes). `support/by-hand.ts` reads from the example what is wanted, so a new field
needs a line in the example and nothing in the test.

200 steps are arranged in about 25 ms. `apps/web/e2e/studio/canvas.e2e.ts` prints how long 1, 10, 50 and 200 steps take until they are on the
screen, and how even the picture moves.

## Another view of a project

A view gets the files of the newest version, what they say, what is wrong with them and whether the person may change them
(`ProjectViewProps` of `project/views.ts`). To add one: its name in `PROJECT_VIEWS` of `apps/web/src/studio/paths.ts`, and a line in `VIEWS` of
`project/views.ts` with its word, its icon and its page. Its address is `/o/<organisation>/studio/projects/<project>/<view>`. After a save it
calls `onReload`. When somebody else saves, the page has the newer version as soon as the person comes back to the window. A view with
`isLive: true` has it after about three seconds (`ProjectStore.look`); it has to cope with other files at any moment.
