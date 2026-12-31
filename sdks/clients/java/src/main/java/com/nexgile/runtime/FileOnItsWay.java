package com.nexgile.runtime;

/** How far a file is that is being handed in: so many bytes the Runtime has, of {@code size}. With the number {@code file} a program goes on that has ended meanwhile. */
public record FileOnItsWay(String file, long sent, long size) {}
