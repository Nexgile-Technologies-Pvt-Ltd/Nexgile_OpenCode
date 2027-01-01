from unittest.mock import MagicMock

from wages.bank import pay_all, valid_account

GOOD = "DE89 3704 0044 0532 0130 00"


def test_accounts():
    assert valid_account(GOOD) and valid_account("GB82WEST12345698765432")
    for wrong in ("", "DE88 3704 0044 0532 0130 00", "DE89!3704 0044 0532 0130 00", "D" * 40):
        assert not valid_account(wrong)


def test_everybody_is_paid():
    bank = MagicMock()
    done: set[str] = set()
    assert pay_all(bank, {"ada": (GOOD, 100)}, done) == {}
    bank.transfer.assert_called_once_with(GOOD, 100, "Wages")
    assert done == {"ada"}
