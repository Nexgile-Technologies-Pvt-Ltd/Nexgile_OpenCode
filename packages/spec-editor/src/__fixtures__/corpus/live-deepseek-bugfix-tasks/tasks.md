# Tasks: login-loop-after-reset

1. [ ] Write a failing test that reproduces the bug: complete a password reset that establishes a session under the current cookie name, then request the login page and assert it does not loop back to login but signs the user in (lands on the authenticated page).
2. [ ] Grep the codebase for the old and new session cookie names; list every reference and identify the stale ones. _Depends: 1_
3. [ ] Introduce/confirm a single exported session-cookie-name constant and replace all literal cookie-name references (login, reset completion, logout, protected-route guard, login-page session check) with it. _Depends: 2_
4. [ ] Fix the login page's session check to use the constant and ensure its redirect logic cannot loop (redirect to landing when a session exists; render the form otherwise; never redirect to login while on login). _Depends: 3_
5. [ ] Confirm the reproduction test from task 1 now passes. _Depends: 4_
6. [ ] Add a test: login page with a valid session cookie (current name) redirects exactly once to the authenticated landing page. _Depends: 4_
7. [ ] Add a test: login page without a session renders the form once with no redirect loop. _Depends: 4_
8. [ ] Add a test: normal login with correct and incorrect credentials behaves as before. _Depends: 4_
9. [ ] Add a test: logout clears the current session cookie and returns to the login page. _Depends: 4_
10. [ ] Add a test: unauthenticated access to a protected route redirects to login exactly once (no loop). _Depends: 4_
11. [ ] Add a test: password reset flow (token validation, password update, success/failure messaging) still works unchanged. _Depends: 4_
12. [ ] Run the full test suite and confirm all tests pass. _Depends: 1, 5, 6, 7, 8, 9, 10, 11_