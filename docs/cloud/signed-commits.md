# Signed commits

A Git server can show beside a commit that it is **Verified**: it was signed with a key that an account there owns, and nobody changed it since. This page
is for an Owner or Admin who wants that for the commits of their agents, for a person who wants their own commits signed, and for whoever reviews how it is
done.

<!-- PRQ-7 (#2321), behind `cloud.signed_commits` (docs/runbooks/kill-switches.md). The app shows this page at /guides/signed-commits (apps/web/src/guides/guides.ts). -->
<!-- The routes: packages/platform-client/src/schemas/git-signing.ts and internal/commit-signing.ts. The code: apps/platform-api/src/modules/git/signing/. -->

## Turn it on

1. **Choose the account that signs.** A Git server calls a commit verified only for an account that has the key *and* the e-mail address of the commit. So
   take an account at your Git server for it, best one that no person uses, such as `nexgile-signer`, and confirm its address there. It needs no right in
   your repositories.
2. Under **Settings**, **Git**, **Signed commits**, press **Make a key**, and enter the name and the address of that account. If you have a key already, you
   can bring its private half instead: Ed25519, RSA from 2,048 bits or ECDSA, without a passphrase.
3. The page shows where the key belongs (later under **Where to enter it**). Press **Copy**. Signed in as that account, add the key there:

| Git server | Where | What to choose |
| --- | --- | --- |
| GitHub | Settings, SSH and GPG keys, New SSH key | Key type **Signing Key** ([GitHub's page](https://docs.github.com/en/authentication/managing-commit-signature-verification/about-commit-signature-verification)) |
| GitLab | Edit profile, Access, SSH keys, Add new key | Usage type **Signing** ([GitLab's page](https://docs.gitlab.com/user/project/repository/signed_commits/ssh/)) |
| Bitbucket Cloud | Personal settings, SSH keys | [Atlassian's page](https://support.atlassian.com/bitbucket-cloud/docs/use-ssh-keys-to-sign-commits/) |
| Bitbucket Data Center | Manage account, SSH keys, from 8.13 | [Atlassian's page](https://confluence.atlassian.com/bitbucketserver/verify-commit-signatures-1279066267.html) |
| Azure DevOps | nowhere | It does not check signatures. The commits are signed all the same, and `git log --show-signature` shows it |

4. Press **Check**, and choose a repository. Nexgile signs an empty commit, pushes it to a branch of its own (`nexgile/signing-check-…`), asks the server, and
   deletes the branch. The commit says `[skip ci]`, so no pipeline starts. The card then says **Verified at GitHub**, or what is missing.

Every commit that is made in a workspace of the organisation is signed from then on: those of a chat and of its threads, of the Source Control panel, of a merge
and of "Update from base". What was made before is not signed again.

This was tried with made-up services that answer as the documents of the servers say, not yet with an account at a real one. **Check** asks your server itself,
so it shows whether it works at yours.

### What the commit then says

The **committer** is the account that signs, because that is what the servers compare. The **author** stays who it was: our bot, or the person, as you chose
under "Whose name stands on a commit and a pull request?".

The App of GitHub cannot do this by itself: GitHub verifies the commits of an App only when they are made through its API, without an author of their own.
The commits of agents are made with Git in the workspace. That is why an account has to hold the key.

## Your own key

Where commits stand in the name of people, each person can have a key of their own under **Account**, **Git accounts**. A commit in their name is then signed with it,
and they are its committer too. Enter it at your own account, as above. A person without one loses nothing: the organisation's account signs, and they stay the author.

Only you see and change your own key. It ends when you take it away, when you leave the organisation, and when the organisation puts nobody's name on commits any more.

## When a commit is not verified

The column **Signed** of "The last commits of your agents" says for each commit how the server sees it.

| It says | What to do |
| --- | --- |
| Verified | Nothing |
| Not verified: no account has the key | Enter it at the account that signs, as a key for signing |
| Not verified: no account has the address | Confirm the address of the committer at the account, or change the account on the card |
| Not verified: the key and the address belong to two accounts | Enter the key at the account that has the address |
| Not verified: the key has ended there | It was revoked or has expired at the server. Change the key |
| Signed | The server was not asked yet, or does not say (Azure DevOps, Bitbucket) |
| Not signed | It was made before there was a key, or an agent left the signature out on purpose |

Once a check finds the key, commits that were not verified before are asked for again. GitHub keeps a commit verified that was so once, also after the key is
deleted there. GitLab does too when a key is deleted, and not when it is **revoked**.

## Change the key

**Change the key** makes a new one beside the old one. Choose when it takes over: now, or a day within the next 90. Until then the old one signs, and the new one can be
entered at the server and checked, so that no commit is without a mark in between. Leave the old public half at the server: what it signed stays verified.

If the private half may be in wrong hands, change the key **now** and take the old one away at the server.

## A branch that takes signed commits only

GitHub's rule "[Require signed commits](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets)" and GitLab's push rule
"Reject unsigned commits" work with it, once the check says verified. When a commit cannot be signed, it is not made, and the agent and the panel say why. Nothing is ever
committed without its signature instead.

## How it is done

- **The private half never leaves the platform.** It is encrypted with the organisation's key in `commit_signing_keys`, bound to its row, and is in no answer, log line,
  audit row, export or workspace. Not even an Owner can read it. It is deleted when the key ends.
- **A workspace sends the text of a commit and gets its signature.** Git calls a small program in the workspace instead of `ssh-keygen`; it asks the workspace's
  runner, and the runner asks the platform (`POST /internal/v1/runner/commit-signing/sign`). So what runs in a workspace can sign while it runs, and has nothing to take along.
- **Only commits are signed, and only those of that workspace.** The platform reads the text: it must be a commit, name the account of the key as its committer, and be for
  a repository of the workspace. What is refused is in the audit log (`git.commit_signature_refused`). So a signature says that a commit was made in a workspace of the
  organisation, not that somebody read it: that is what the review of a pull request is for.
- **A person's own key** signs only while they are in the workspace, only in sessions of theirs, and only what has the address of their account at that server.
- **When the platform is away**, a commit waits for up to a minute, and then fails with a sentence that says so.
- **Who may do what**: every member sees the public half. Owners and Admins make, change, check and remove the organisation's key; each is in the audit log
  (`git.signing_key_added`, `git.signing_key_changed`, `git.signing_key_removed`, `git.signing_checked`).
- `git log --show-signature` in a workspace knows the organisation's keys, also those of before, and the own keys of the people who can open the workspace.
- The signature is the one of OpenSSH ([PROTOCOL.sshsig](https://github.com/openssh/openssh-portable/blob/master/PROTOCOL.sshsig)), with the namespace `git`, as
  Git itself writes and reads it (`gpg.format = ssh`).
