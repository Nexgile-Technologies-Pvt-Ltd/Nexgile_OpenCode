# Implementation Plan

- [ ] 1. Extend addTodo with an optional due date
  - [ ] 1.1 Add the normaliseDueDate helper
  - [ ] 1.2 Add the dueDate field
  - _Requirements: 1.1, 1.2_

- [ ] 2. Implement listOverdue(now)
  - [ ] 2.1 Write listOverdue
  - [ ] 2.2 Export listOverdue
  - _Requirements: 2.1_
  - _Depends: 1_

- [ ] 3. Add tests
  - [ ] 3.1 Due-date cases
  - [ ] 3.2 listOverdue cases
  - _Depends: 2_
