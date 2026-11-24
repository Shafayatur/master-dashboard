# Metric dictionary (v0.2, 2026-10-14)

All dates are Dhaka time (stored UTC + 6h). All investor figures use `user."userType" = 'investor'` and
exclude soft-deleted rows (`"deletedAt" IS NOT NULL`). Amounts are BDT.

## Sales
| Metric | Definition |
|---|---|
| Investment value | `SUM(deposits.amount)` by `deposits."date"` for the selected deposit statuses (default `approved`). `deposits."createdAt"` is unreliable and never used. |
| Reinvest deposits | `deposits."paymentMethod" = 'reinvest'`; included in sales, with a toggle to exclude. |
| Cancelled orders with approved deposits | Rare (44 of 5,417 cancelled orders on 2026-10-14); ignored, as decided. |
| Future-dated rows | Deposits and payouts dated after today exist. Every "to date" figure is capped at today (Dhaka); a counter shows how many rows are excluded. |
| Reconciliation | Monthly sales by `deposits."date"` (+6h, approved) matched the IR daily tracker for September 2026. |
| Money arithmetic | Amount columns are `float`. Always `SUM(amount::numeric)` and round for display. |

## Funnel
| Metric | Definition |
|---|---|
| Registrations (interest) | Investor users by `user."createdAt"` |
| Tickets booked (consideration) | Orders in the period (any status), cancelled share shown separately |
| Tickets invested | Distinct orders with an approved deposit in the period. An order can have several approved deposits (about 4% of invested and closed orders), so tickets differ from deposit counts. |
| Unique / new / old investors | Distinct `order."userId"` on approved deposits. New = first-ever approved deposit falls in the period; old = had one before the period start |
| Conversion | Share of a registration cohort with an approved deposit within 7 / 30 / 90 days and ever |

## Investment depth
| Metric | Definition |
|---|---|
| Investment | An order with status `invested` or `closed`, with `"deletedAt" IS NULL`, belonging to a live investor user (`user."userType" = 'investor'`, `"deletedAt" IS NULL`). Booked, verifying, and other order statuses do not count. |
| Investment number | An investor's first qualifying order is investment 1; each additional qualifying order increments the count. |
| Depth bucket | Investors with at least one investment are grouped into `1`, `2`, `3`, and `4plus` (four or more). Single = exactly 1; multiple = 2 or more. |
| Bucket share | Bucket investor count / all investors with at least one investment x 100. |
| Snapshot | Ignores date, product, and other dashboard filters, like the Investor segments card. |
| Export lifetime value | Sum of approved deposits on invested or closed orders, matching the action-list lifetime-value definition. First and latest investment dates use the order's `investmentDate` in Dhaka time. |

## Segments (per investor, across all their orders)
Maturity of an order = last `return_schedules."paymentDate"`, else `COALESCE(investmentDate, createdAt) + productDuration`.

| Segment | Rule |
|---|---|
| Active | Has any order with status `invested`, regardless of maturity. |
| Recently active | Has no `invested` orders and the latest maturity of their `closed` orders was 0-30 days ago |
| Cooling | Has no `invested` orders and the latest maturity of their `closed` orders was 30-90 days ago |
| Inactive | Has no `invested` orders and the latest maturity of their `closed` orders was more than 90 days ago |
| Prospect | Registered and has no `invested` or `closed` orders |

Only `closed` orders determine the maturity-based segments; an investor with any `invested` order is always Active. Investors with no `invested` orders and no `closed` orders are Prospects. Invested orders past maturity remain an "overdue" attention counter. Thresholds are editable (`app_settings.segment_thresholds`).

## Reinvestment (three levels, labelled honestly in the UI)
1. **Confirmed**: deposit with `paymentMethod = 'reinvest'`.
2. **Payout-linked (estimated)**: approved deposit by an investor who received a completed payout in the previous 30 days.
3. **Repeat investor**: the investor's 2nd or later investment.

Observed 2026-10-14: confirmed reinvest deposits are 34 (about 0.2% of sales), so level 2 is the metric that carries decisions.

## Products
| Metric | Definition |
|---|---|
| Units sold | `SUM(order.quantity)` over orders with status `invested` or `closed` |
| Units left | `products.stock` (confirmed: units remaining) |
| Fill rate | sold / (sold + left). Sanity check 15 verifies this reading. |
| Shariah filter | Shown only when at least one product is Shariah (0 of 496 on 2026-10-14). |
| Active products | 8 of 496 on 2026-10-14. |

## Money out
Paid = `returns.status = 'completed'` by `returns."date"`; in flight = `initiated`; upcoming = `return_schedules."paymentDate"`.
- **Running investment value** = `order."totalAmount"` summed across live investor orders with status `invested` whose maturity is on or after now. Maturity is the latest schedule payment date when a schedule exists, otherwise investment date plus product tenure; overdue orders are excluded.
- **Scheduled payout liability** = future schedule installments (`return_schedules."paymentDate" >= now`) for those running investments, summed from `totalAmount` (principal plus profit). The card also shows installment count and principal/profit subtotals.

## Cash flow by month
- Whole-life monthly view: starts at the first Dhaka month with qualifying activity and runs through the current month, capped at today. Months between first activity and today are zero-filled. The first activity month is computed from approved deposits and completed payouts on live investor users and live orders.
- Money in = approved, non-deleted deposits on non-deleted orders belonging to live investor users, by `deposits."date"`. Reinvest is the portion where `deposits."paymentMethod" = 'reinvest'`.
- Money out = completed, non-deleted payouts joined to non-deleted orders and live investor users, by `returns."date"`.
- Net = money in minus money out.
- Ignores dashboard filters.

## Targets
Entered manually per month (`monthly_targets`, Neon). Achievement = month-to-date sales / target.

## Command Center definitions (implemented in `src/lib/queries/overview.ts`)
- **Ticket** = one order. Tickets booked use `order."createdAt"` (any status, cancelled share shown); tickets invested = distinct orders with a matching deposit in the period.
- **Registrations, booked and invested are period activity, not a cohort funnel.** Cohort conversion arrives with the Investors tab.
- **Deposit/order/product filters** apply to sales, tickets invested, investors and the trend. Registrations ignore them. The Segment filter is not applied on this page yet.
- **Needs attention** is always "right now" and ignores the filters: pending deposits, bookings open more than 3 days, payouts in flight, investments maturing in the next 14 days.
- **Target pacing** compares month-to-date sales for the selected deposit statuses (default `approved`; all products, investors only) with the manual monthly target; other dashboard filters are ignored. Projection = actual / days elapsed x days in month.
- Trend is daily up to 92 days, monthly beyond that; the compare line is aligned by position in the period.

## Command Center visuals (implemented in `src/lib/queries/home.ts`)
`getHome()` returns the Command Center data plus everything the visual layout needs. All timestamps are shifted +6h (Dhaka); amounts are BDT; every query is investors only with `"deletedAt" IS NULL`.
- **Sparklines (`kpiSpark`)**: one value per `series` label, zero-filled, same buckets as the trend (daily up to 92 days, monthly beyond). Sales, tickets invested and unique investors use the same filtered deposits as the KPI cards (tickets and investors are distinct per bucket, so they do not add up to the period total). Tickets booked use `order."createdAt"` (any status, product filters). Average ticket = sales / tickets invested per bucket, 0 without tickets.
- **New investors (spark)**: an investor with a filtered deposit in the range is counted once, in the bucket of their first-ever approved deposit when that falls inside the range, so the buckets add up to the KPI "new investors".
- **Registrations (spark)**: `user."createdAt"`; the deposit, order and product filters do not apply.
- **Payouts**: completed payouts (`returns.status = 'completed'`) by `returns."date"` in the same buckets; no product or deposit filters. The `excludeReinvest` (`xr=1`) filter excludes payouts with `returns."paymentMethod" = 'reinvest'`; NULL or other payment methods remain.
- **Sales vs reinvest**: approved deposits of the last 6 Dhaka months including the current one (up to today), split into `paymentMethod = 'reinvest'` and everything else. Ignores the filters and the selected range. `month` is the first day of the month.
- **By project / by category**: sales in the range with every active filter, top 5 plus an "Others" row for the rest; `share` is value / sum of the returned rows x 100. A product in several categories counts in each, so category shares are shares of that sum (it can exceed total sales).
- **Payouts by category**: completed payouts in the range by the paid order's product category, top 5 plus "Others", same multi-category rule. Only `excludeReinvest` (`xr=1`) applies; NULL or other payment methods remain.
- **Investor totals**: `registered` = all-time investors; `everInvested` = investors with at least one approved deposit; `active` = investors in segment Active. Segments reuse `segments()` from the Investors tab and follow the maturity rules in the Segments table above.
- **Recent activity**: the latest 10 events, newest first, from approved or pending deposits (`deposits."date"`), completed payouts (`returns."date"`), investor registrations and bookings (orders with status `booked` or `verifying`, by `order."createdAt"`). Not filtered. Events dated after the current time are left out (the source contains a few future-dated rows).

## Sales and Investors extras (implemented in `src/lib/queries/tabs-extra.ts`)
`getSalesExtras(filters, today)` and `getInvestorsExtras(today)`. Timestamps are shifted +6h (Dhaka), investors only, `"deletedAt" IS NULL`, plain JSON.
- **New vs returning investors (`newVsReturning`)**: one entry per bucket label of the sales trend (daily up to 92 days, monthly beyond; zero-filled), over the same filtered deposits as the Sales tab. Counts **distinct investors** with filtered sales in the bucket: `newInvestors` = their first-ever approved deposit falls in that same bucket, `returning` = it falls in an earlier bucket. An investor whose first approved deposit comes after the deposit shown (for example a pending deposit made before the first approval, with the deposit-status filter including pending) is neither and is left out of that bucket. An investor with several deposits in a bucket counts once.
- **Weekday pattern (`weekday`)**: filtered sales by Dhaka weekday, Monday first (`day` 0 = Monday), always 7 entries; `deposits` counts deposit rows. Only the weekday is derived from `deposits."date"` because that column may carry no time of day; there is deliberately no hour dimension for sales.
- **Booking heatmap (`bookingHeat`)**: orders created in the range (`order."createdAt"`, any status), by Dhaka weekday (rows Mon..Sun) and hour (columns "00".."23"). The product and order-status filters apply (same rule as "tickets booked"); the deposit-status, payment-method and investor-kind filters do not.
- **Registrations vs first investments (`registrationsVsFirst`)**: the last 12 Dhaka months including the current one, capped at today; `month` is the first day of the month. `registered` = investors by `user."createdAt"`; `firstInvestments` = investors whose first-ever approved deposit (`deposits."date"`, all-time) falls in that month. No dashboard filters. The two series are monthly activity counts, not a cohort funnel: a person can register in one month and invest in another.
