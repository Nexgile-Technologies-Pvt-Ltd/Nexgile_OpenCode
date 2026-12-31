permit (
  principal == Agent::"customs-reporter",
  action in [Action::"ask-perplexity", Action::"search-news", Action::"search-pictures", Action::"search-videos"],
  resource
);

permit (
  principal in Role::"employee",
  action in [Action::"ask-perplexity", Action::"search-news", Action::"search-pictures", Action::"search-videos"],
  resource
);
