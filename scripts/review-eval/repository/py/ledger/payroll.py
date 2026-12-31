"""Pays everybody of a list, and says who could not be paid."""
from .ledger import Account, NotEnough, transfer


def pay_all(company: Account, wages: dict[str, int], accounts: dict[str, Account]) -> dict[str, str]:
    """Answers name -> 'paid', 'no account' or 'not enough'. One that fails stops nobody else."""
    said: dict[str, str] = {}
    for name, cents in wages.items():
        account = accounts.get(name)
        if account is None:
            said[name] = "no account"
            continue
        try:
            transfer(company, account, cents)
            said[name] = "paid"
        except NotEnough:
            said[name] = "not enough"
    return said
