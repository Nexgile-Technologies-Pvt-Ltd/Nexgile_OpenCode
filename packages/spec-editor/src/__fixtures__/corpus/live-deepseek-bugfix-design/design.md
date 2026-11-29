# Fix Design: login-loop-after-reset

## Root Cause Analysis
The session cookie was renamed, but not every reference was updated. The login page's "is there already a session?" check (and possibly the post-reset session establishment) still uses the old cookie name. After a reset, the session exists under the new name; the login page looks for the old name, finds nothing, and redirects to login — looping. The mismatch is a single-source-of-truth problem: the cookie name is duplicated as a literal in more than one place instead of being referenced from one constant.

## Fix Approach
1. Locate every reference to the old cookie name (grep the codebase) and the canonical new name.
2. Make the session cookie name a single exported constant used by every reader and writer of the session cookie (login, reset completion, logout, protected-route guard, login-page session check).
3. Update the stale references to use the constant, so the login page detects the post-reset session and signs the user in.
4. Ensure the login page's redirect logic cannot loop: if a session is detected, redirect to the authenticated landing page; if not, render the form — never redirect back to login when already on login.

## Alternatives Considered
- **Accept both old and new cookie names during a transition.** Rejected as the primary fix: it papers over the duplication and leaves two sources of truth. Could be a temporary migration aid only if live sessions under the old name must survive.
- **Change only the login-page check.** Rejected: if other readers/writers also use the old name, the bug reappears elsewhere; the constant approach fixes all sites at once.
- **Clear the cookie and force re-login.** Rejected: does not fix the loop and degrades the reset experience.

## Regression Risk
- Low-to-moderate: touching session-cookie reads/writes affects authentication broadly. Mitigated by centralising on one constant and by tests covering login, logout, reset, and protected-route redirects.
- Risk that a missed reference remains; mitigated by grepping for both old and new names and asserting only the constant is used.
- Risk of redirect-loop logic changes affecting unauthenticated access; covered by an explicit no-loop test.

## Test Plan
- **Reproduction test (failing first):** simulate a completed password reset that sets a session under the current cookie name, then request the login page; assert it does NOT redirect back to login and instead signs in / lands on the authenticated page. This must fail before the fix.
- **Session detection test:** login page with a valid session cookie (current name) redirects once to the landing page.
- **No-session test:** login page without a session renders the form once, no redirect loop.
- **Unchanged-behaviour tests:** normal login (success/failure), logout clears the current cookie, protected route redirects unauthenticated users once, reset flow messaging unchanged.
- **Full test run:** entire suite green.
