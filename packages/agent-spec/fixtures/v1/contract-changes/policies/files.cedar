// The process reads and writes files. Nobody else does it with this package.
permit (
  principal == Workflow::"compare-contract",
  action in [
    Action::"find-ticket", Action::"last-contract", Action::"look-in-folder", Action::"look-at-ticket", Action::"look-in-archive",
    Action::"put-comparison", Action::"remove-comparison", Action::"add-to-ticket", Action::"remove-from-ticket", Action::"hand-to-archive"
  ],
  resource
);

permit (
  principal == Workflow::"archive-contract",
  action in [Action::"find-ticket", Action::"contract-of-ticket", Action::"look-in-archive", Action::"hand-to-archive"],
  resource
);

permit (
  principal == Workflow::"open-year",
  action in [Action::"open-folder", Action::"look-in-folder"],
  resource
);

// The folder of the contracts is opened with the account of the person who starts it, so that person needs the same rights.
permit (
  principal in Role::"legal-desk",
  action in [
    Action::"find-ticket", Action::"last-contract", Action::"look-in-folder", Action::"look-at-ticket", Action::"look-in-archive",
    Action::"put-comparison", Action::"remove-comparison", Action::"add-to-ticket", Action::"remove-from-ticket", Action::"hand-to-archive",
    Action::"open-folder", Action::"contract-of-ticket"
  ],
  resource
);
