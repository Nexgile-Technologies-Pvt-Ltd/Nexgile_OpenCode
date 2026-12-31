"""Money that moves between accounts. Amounts are whole cents."""
from dataclasses import dataclass, field


class NotEnough(Exception):
    pass


@dataclass
class Account:
    number: str
    balance: int = 0
    history: list[str] = field(default_factory=list)


def deposit(account: Account, cents: int) -> None:
    if cents <= 0:
        raise ValueError("a deposit is more than nothing")
    account.balance += cents
    account.history.append(f"+{cents}")


def transfer(source: Account, target: Account, cents: int) -> None:
    """All of it, or nothing: when it is refused, no account has changed."""
    if cents <= 0:
        raise ValueError("a transfer is more than nothing")
    if source.number == target.number:
        raise ValueError("source and target are the same account")
    if source.balance < cents:
        raise NotEnough(source.number)
    source.balance -= cents
    target.balance += cents
    source.history.append(f"-{cents} to {target.number}")
    target.history.append(f"+{cents} from {source.number}")


def split(cents: int, people: int) -> list[int]:
    """Shares that together are exactly `cents`; the first ones get the cent more."""
    if people <= 0:
        raise ValueError("nobody to share with")
    share, rest = divmod(cents, people)
    return [share + 1 if i < rest else share for i in range(people)]
