package com.nexgile.runtime;

/** A file that was handed in. It stands in the input of a start as it is. */
public record SentFile(String id, Api.FileInfo info) {}
