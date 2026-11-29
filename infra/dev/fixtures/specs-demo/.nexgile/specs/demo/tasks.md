# Implementation Plan

- [ ] 1. Add items to the list
  - Create the `TodoList` class with `add(title)`
  - Refuse an empty or blank title
  - _Requirements: 1.1, 1.2_
- [ ] 2. Mark items done
  - Add `done(id)` and refuse an unknown id
  - _Requirements: 2.1, 2.2_
- [ ] 3. List the open items
  - Add `open()` returning the items not done, in order
  - _Requirements: 3.1_
- [ ] 4. Test every acceptance criterion
  - Write `src/todo.test.ts` with one test per criterion
  - _Requirements: 1.1, 1.2, 2.1, 2.2, 3.1_
- [ ] 5. Document the library
  - Describe `add`, `done` and `open` in the README
  - _Requirements: 1.1, 2.1, 3.1_
