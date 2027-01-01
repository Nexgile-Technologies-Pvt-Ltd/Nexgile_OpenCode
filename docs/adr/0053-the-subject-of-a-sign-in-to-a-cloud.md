# 0053. The subject of a token for a customer's cloud never changes its form, and names the organisation by a name that is never given twice

- Status: Accepted
- Date: 2026-12-31
- Decision: D53
- Decided by: dev39, in MCH-13, as the plan #2293 of the owner leaves it to the developer
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2338

## Context

Commands of a workspace sign in to a customer's cloud with a token that the platform signs (MCH-13, `docs/cloud/cloud-sign-in.md`). The customer writes into a
policy of their cloud which tokens it takes. Amazon can compare only the audience and the subject, Azure takes only one exact subject, and Google takes at most 127
bytes. So the subject has to say which work it is, and nobody can change its form later without breaking policies that we cannot see.

An organisation can change its address, and after 30 days another organisation may take the old one (`org_slugs`). A policy for `org:acme:…` would then let in
strangers.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. The ids of organisation, repository and thread | nothing | never changes | nobody can read a policy, and a mistake in it is not seen |
| B. The address of the organisation as it is now | nothing | easy to read | another organisation takes the address, and the policy lets it in |
| C. The address at the first sign-in, fixed from then on and never given twice | a small table (`identity_names`) | easy to read, and always the same organisation | the name in the tokens can differ from today's address |
| D. The person or the thread in the subject | nothing | narrower rules | no policy can be written before the work starts, and Azure would need one for each |

## Recommendation

C, with the repository and the branch from which the work began.

## Decision

2026-12-31, C. The subject is `org:<name>:repo:<repository>:branch:<branch>`, or `org:<name>:workspace:<id>` for work without a repository, with `outside:` in
front for work that something outside started.

- What is not a letter, a digit or one of `._/@-` is written with `%`, so that no name holds a sign that a policy understands.
- A subject that is longer than 127 characters is cut with a part of its SHA-256 at the end, first the branch, then the repository.
- `outside:` stands in front and not behind, so that a policy with `org:<name>:*` does not let such work in.
- Sets of rules are not in the subject, because work can be under several. Where a cloud cannot look at the claim `rule_sets` (Amazon), the sign-in has an
  audience that no other sign-in of the organisation has.

## Consequences

- `packages/platform-client/test/cloud-sign-ins.test.ts` holds examples of subjects that may never change. Whoever wants another form adds a second one beside
  this, which a customer chooses, and leaves this one as it is.
- The name stays taken when an organisation is deleted: `identity_names` has no foreign key that would free it.
- A repository that is renamed has another subject. The page shows it, and the guide says so.

## Issues this unblocks

LST-6 (#2406), which says how each gap was closed.

## Until accepted

Nothing waits: the choice is made.

## How to revisit

When a cloud that customers use takes no subject of this form, or when customers ask for rules that these subjects cannot say: add a second form beside this one,
as a new ADR, and let the sign-in say which one it uses. This form stays for every policy that was written with it.
