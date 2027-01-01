# Switching on "What to do in other systems": for and against

**Decided by the owner on 1 January 2027: first for our own organisation, for two weeks. Everybody else gets it after that, or not.** [How it is opened](#how-it-is-opened)
says what to type. What follows was written for that decision.

The feature is built and tested ([outside-actions.md](outside-actions.md), NXT-1, issue #2281). It is off by default (`specs.outside_actions`), and no
other part of the product needs it.

**In one sentence:** after a meeting, a run or a decision an agent writes one list of what has to be done in Jira, Azure DevOps, GitHub, GitLab, Confluence and Feedback, and a person does it with one yes.

## What speaks for it

- **It saves carrying words from window to window.** The made-up meeting of the tests needs five things in three systems. By hand that is five windows; here it is
  one list to read.
- **What was decided is not forgotten.** What a meeting means for other systems is written down the same day, with the sentence it rests on.
- **It is safe by its construction.** The agent cannot write. A person sees exactly what is sent. It is done with their own account, so the other system decides what they
  may do. It is done once, and when nobody knows whether it was, a person looks.
- **It can be opened in steps:** first for one organisation, and in it one kind, for example only comments.

## What speaks against it

- **We write into systems that are not ours.** A wrong sentence that a person waved through stands in the customer's Jira with their name. The question before it is good, but
  people get used to pressing yes.
- **We keep tokens that can write.** Until now every connection only reads. These are encrypted as all others are, each belongs to one person, and nobody can read
  them again; they are still worth more to a thief.
- **Each person has to make a token** in each system. That is some minutes of work, and some companies do not allow it.
- **Comments and new tickets cannot be taken back** from here.
- **It is a product beside Specs.** It has to be kept working against six systems that change.

## How it is opened

1. Whoever runs the servers opens it for the one organisation, after the release that has the feature is there. Nobody else gets it:

   ```bash
   bun run admin flags set specs.outside_actions --enabled true --allow-org <slug of our organisation> \
     --reason "Two weeks in our own organisation (#2281)" --operator <your email>
   ```

2. Its Owner allows two kinds of action, under **Settings, Connections, Actions in other systems**: **Write a comment at a ticket** and **Answer a message in Feedback**. None is allowed before that.
3. Whoever wants to say yes to an entry adds their own token for the system once. Without one the entry can be read, not done.
4. After two weeks look at the audit log: how many entries were found, approved, changed before the yes, left out, and not done, and why. When fewer than half of the
   entries are approved, the list is not good enough yet.
5. Then the other kinds, then other organisations.

**What was recommended, and decided:** our own organisation first, with those two kinds. It is not opened for everybody before two weeks without an entry of "nobody knows".
