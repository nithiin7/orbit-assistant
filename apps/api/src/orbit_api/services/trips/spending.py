"""A trip's spending from the Finance expenses and refunds counted towards it. Pure."""

from collections import defaultdict
from collections.abc import Sequence

from orbit_api.services.finance.money import Currency
from orbit_api.services.trips.models import (
    CategoryTotal,
    CurrencyTotal,
    TripExpense,
    TripSpending,
)


def signed(expense: TripExpense) -> int:
    """What it adds to spending: a refund takes its amount back off."""
    return -expense.amount if expense.type == "refund" else expense.amount


def summarize(
    budget: int | None, budget_currency: Currency | None, expenses: Sequence[TripExpense]
) -> TripSpending:
    """Totals per currency (never converted), and per category in the main currency: the
    budget's, or else the one with the most spent."""
    by_currency: defaultdict[Currency, int] = defaultdict(int)
    for expense in expenses:
        by_currency[expense.currency] += signed(expense)
    if budget_currency is not None:
        by_currency[budget_currency] += 0
    totals = sorted(
        (CurrencyTotal(currency, spent) for currency, spent in by_currency.items()),
        key=lambda total: (total.currency != budget_currency, -total.spent, total.currency),
    )
    main = totals[0].currency if totals else None
    by_category: dict[object, CategoryTotal] = {}
    for expense in expenses:
        if expense.currency != main:
            continue
        current = by_category.get(expense.category_id)
        spent = (current.spent if current else 0) + signed(expense)
        by_category[expense.category_id] = CategoryTotal(
            expense.category_id, expense.category_name, spent
        )
    categories = sorted(by_category.values(), key=lambda total: (-total.spent, total.name or "￿"))
    return TripSpending(
        budget=budget,
        budget_currency=budget_currency,
        expenses=tuple(sorted(expenses, key=lambda e: e.occurred_on, reverse=True)),
        totals=tuple(totals),
        categories=tuple(categories),
    )
