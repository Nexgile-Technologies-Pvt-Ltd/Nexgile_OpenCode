// The help desk looks things up.
permit (
  principal == Agent::"help",
  action in [Action::"search-help", Action::"get-order", Action::"get-parcel"],
  resource
);

// In a talk it works for the visitor, so everybody without an account needs the same rights. Whose order it is, the window asks first.
permit (
  principal in Role::"visitor",
  action in [Action::"search-help", Action::"get-order", Action::"get-parcel"],
  resource
);
