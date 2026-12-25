"""What the kit says when code describes no agent package."""

__all__ = ["WrongExpression", "WrongPackage"]


class WrongPackage(Exception):
    """Something in the code cannot stand in an agent package. The message says what to write."""


class WrongExpression(WrongPackage, TypeError):
    """Something in the code is no expression of an agent package. The message says what to write."""
