# Bug Analysis: login-loop-after-reset

## Summary
After a password reset, the login page reloads in an endless loop instead of signing the user in. The regression started when the session cookie was renamed, so the code that completes the reset flow is still looking for the old cookie name, fails to detect the new session, and redirects back to the login page — which repeats.

## Current Behaviour
WHEN a user completes a password reset and is redirected to the login page, the page reloads continuously and the user is never signed in.

### Steps to Reproduce
1. Request a password reset for a valid account.
2. Follow the reset link and submit a new password.
3. On success the reset handler creates a session and redirects to the login page (or to a post-login landing route).
4. The login page checks whether a session already exists; the check looks for the old cookie name and finds nothing.
5. The login page redirects back to itself / to the login route, and step 4 repeats — an infinite reload loop.

Environment: web app, any modern browser, reproducible on the standard login/reset routes after the session-cookie rename change.

Error output: no exception is raised; the symptom is a redirect loop (browser shows repeated reloads of the login page), so there is no stack trace — the evidence is behavioural.

## Expected Behaviour
- WHEN a user successfully completes a password reset THEN THE system SHALL establish a session under the current (renamed) session cookie.
- WHEN the login page loads and a valid session cookie is present THEN THE system SHALL sign the user in and redirect to the authenticated landing page instead of reloading the login page.
- WHEN the login page loads and no valid session is present THEN THE system SHALL render the login form once, without looping.

## Unchanged Behaviour
- The password reset flow itself (token validation, password update, success/failure messaging) must keep working as today.
- Normal login with correct and incorrect credentials must behave exactly as today.
- Logout must continue to clear the session cookie (under the current name) and return the user to the login page.
- Any other route that reads the session cookie must keep reading the current cookie name.
- Unauthenticated users visiting protected routes must still be redirected to login (once, not looping).

## Root Cause
The session cookie was renamed, but the code path that the login page uses to detect an existing session (and/or the reset handler that sets the session) still references the old cookie name. As a result the session created after a password reset is written/read under mismatched names: the login page never sees a valid session, so its "already signed in" redirect sends the user back to the login page, which repeats indefinitely.

Confidence: high that the cause is a stale cookie-name reference introduced by the rename. The exact file/function (the session helper's cookie-name constant versus the login route's session check) should be confirmed by grepping the codebase for the old cookie name and comparing it with the new one before implementing.
