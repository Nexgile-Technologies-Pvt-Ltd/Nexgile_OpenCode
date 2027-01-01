"""The transfers of a month."""

from typing import Protocol


class Bank(Protocol):
    def transfer(self, account: str, cents: int, words: str) -> str: ...


class BankAway(Exception):
    pass


def valid_account(account: str) -> bool:
    """The check digits of an IBAN."""
    text = account.replace(" ", "").upper()
    if not 15 <= len(text) <= 34 or not text.isalnum():
        return False
    turned = text[4:] + text[:4]
    return int("".join(str(int(c, 36)) for c in turned)) % 97 == 1


def pay_all(bank: Bank, wages: dict[str, tuple[str, int]], done: set[str]) -> dict[str, str]:
    """Pays everybody once. `done` holds whom an earlier try has paid, and is kept by the caller also when this one breaks off."""
    failed: dict[str, str] = {}
    for person, (account, cents) in wages.items():
        if person in done:
            continue
        if not valid_account(account):
            failed[person] = "The account is wrong."
            continue
        for attempt in range(3):
            try:
                bank.transfer(account, cents, "Wages")
                done.add(person)
                break
            except BankAway:
                if attempt == 2:
                    failed[person] = "The bank did not answer."
    return failed
