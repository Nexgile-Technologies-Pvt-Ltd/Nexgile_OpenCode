# Places: where each feature is live

A new system rarely goes live everywhere on one day. It is live in Germany, in pilot in Spain and not yet in France. Then
"How long does a customer have to pay?" has two right answers, and the document of the feature gives only the new one. The
places of a project (RPL-7) say for each feature in which country, for which customer or at which site it is live.

Open **Features** and choose **Where features are live** (`…/specs/<KEY>/places`). The page switches nothing on or off: it writes
down what is live, for people and for the agent.

## The places

A person says what the places are, in one word ("countries", "customers", "sites"), and adds up to 300 of them, one name on each
line. A place can be in one **group**, such as a region or a wave of the rollout. **Places** on the page lists them: there they
get another name or group, or are deleted. A name is there once in a project, in whatever upper or lower case.

**The names can be names of customers.** They are shown only to people with a role of their own on the project (and to owners and admins of
the organisation). Somebody who reads the project because it is open to the whole organisation sees "Place 1", "Place 2" and
the states. An export of this page has no names unless the person asks for them, and only somebody who may see them can. [The export of the
organisation's data](../cloud/organisation-settings.md#data), which its owners and admins make, has them. No name is in the
address of a page, in the activity, in the audit log or in a log line.

## The states

| State | It means | Which system counts there |
| --- | --- | --- |
| **Not yet** | Nothing was decided for the place, or it comes later. Every place begins like this | the old one |
| **Pilot** | Some people there try it; it can have a day | both |
| **Live** | Everybody there uses it, since a day | the new one |
| **Off** | It was live there and is not any more, since a day | the old one |
| **Not planned** | It will not come to this place | the old one |

A day cannot be in the future: what is planned belongs in a [transition step](transition.md).

## The matrix

Features are the rows, places the columns in their groups. Beside each name stands how much is live. Filters find a feature or a
place by its words, one group, or the features with a state somewhere.

An editor chooses cells and sets them all at once: with the mouse (a drag, or a click with Shift; the name of a place or a group
chooses its column, the double tick the row) or with the keyboard (arrow keys, with Shift for more cells, Shift+Space the
row, Ctrl+Space the column, Ctrl+A everything shown, Enter for the form). The form can also set the whole group of a chosen
place, or every place.

**One action is one change**, however many cells it has. **Undo** stands beside the sentence about it and in the list of the latest changes, and puts
the cells back as they were. A cell that somebody changed again since then stays as it is, and the page says how many did. The latest 100
changes can be taken back; the list shows 20.

When a [parity plan](parity.md) compares two folders of the same project, the features of the old side are not in the matrix.

## A transition step for some places

A [transition step](transition.md) can be **only for** some of the places: a wave of the rollout. When the step gets its real day, the
page of the places proposes what that means, and a person sets the states or leaves them:

- Everything the feature stands for is used in the new system: live, since the day of the step.
- Part of it, or only for some groups of people: pilot.
- Nothing of it any more, where it was live or in pilot: off.

What does not follow from the step stays as it is, and a feature that is live never goes back to a pilot because of a step. After an undo the
page asks again.

## One feature, for one place

The page of a feature says "Live in 4 of 11 countries". Choose a place in **Show for…**, and a feature that is not live there
says so above its text, with links to the features of the old system that it stands for in the parity plan. The choice stays for
the next feature, in this browser and for this project.

[Search](search.md) does the same: with `project:KEY` in the words, the page offers the project's places, and each result in a
feature says the state of the feature in the chosen one.

## Asking the agent

"What can a customer in France do today?" is answered with the rules of the system that counts in France, and the answer says
which one that is (`list_live_features`, [mcp.md](mcp.md#list_live_features)). The agent gets only the rules that count there, so it cannot
mix the two systems up. When the new text has [variants](variants.md) and one is called as the place is, the rules are
those that hold for it; the rules of the old system go by the variants of its own project. The rules of an old project that the person may not read stay out, and the agent says so. It changes nothing here.

## Who may do what

Everyone who reads the project reads the page. Editors, admins and owners of the project change it. The same feature with
different rules in different countries is not part of this: write such rules in the feature's document.

## Limits

300 places a project, names of 200 characters, groups of 100. Copying a project does not copy its places. The kill switch
is [`specs.places`](../runbooks/kill-switches.md#specsplaces): while it is off the places can be read and exported, search and the
agent still answer for them, and the links to the page and **Show for…** are hidden.
