from decimal import Decimal


def judge(seen, tolerance="0.01"):
    lines = seen["output"]["lines"]
    total = Decimal(str(seen["output"]["total"]))
    summed = sum((Decimal(str(line["amount"])) for line in lines), Decimal(0))
    if abs(summed - total) > Decimal(str(tolerance)):
        return {"mark": "wrong", "reason": f"{total} is not {summed}", "places": ["total"]}
    return {"mark": "right", "reason": f"{len(lines)} lines make {summed}"}
