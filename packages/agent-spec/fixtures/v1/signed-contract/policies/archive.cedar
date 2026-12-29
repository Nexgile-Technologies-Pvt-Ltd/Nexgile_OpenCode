// The process fetches a contract and files it. Nobody else touches the archive.
permit (
  principal == Workflow::"file-signed-contract",
  action in [Action::"get-document", Action::"check-signature", Action::"find-document", Action::"file-contract", Action::"add-note", Action::"remove-note"],
  resource
);
