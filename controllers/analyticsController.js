import Account from '../models/Account.js';
import Transaction from '../models/Transaction.js';
import { roundCurrency } from '../middleware/validation.js';

const VALID_PERIODS = ['daily', 'weekly', 'monthly'];

function toDateKey(date) {
  return date.toISOString().split('T')[0];
}

function formatDayLabel(date) {
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

function getPeriodRange(period, monthParam) {
  const now = new Date();

  if (monthParam || period === 'monthly') {
    let year = now.getUTCFullYear();
    let monthIdx = now.getUTCMonth();

    if (monthParam) {
      const [y, m] = monthParam.split('-').map(Number);
      year = y;
      monthIdx = m - 1;
    }

    const startDate = new Date(Date.UTC(year, monthIdx, 1, 0, 0, 0, 0));
    const endDate = new Date(Date.UTC(year, monthIdx + 1, 0, 23, 59, 59, 999));
    const days = endDate.getUTCDate();
    return {
      startDate,
      endDate,
      days,
      month: `${year}-${String(monthIdx + 1).padStart(2, '0')}`,
    };
  }

  const endDate = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999)
  );

  const days = period === 'weekly' ? 7 : 1;

  const startDate = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() - (days - 1),
      0,
      0,
      0,
      0
    )
  );

  return { startDate, endDate, days, month: null };
}

async function computeBudgetSummary(user, preloadedAccounts = null) {
  const now = new Date();
  const currentMonth = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const startOfMonth = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0)
  );
  const endOfMonth = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0, 23, 59, 59, 999)
  );

  const [accounts, transactions] = await Promise.all([
    preloadedAccounts
      ? Promise.resolve(preloadedAccounts)
      : Account.find({ userId: user._id }).select('balance').lean(),
    Transaction.find({
      userId: user._id,
      type: { $in: ['EXPENSE', 'DEPOSIT', 'WITHDRAWAL'] },
    })
      .select('type amount fundSource date createdAt')
      .lean(),
  ]);

  const netBalance = roundCurrency(
    accounts.reduce((sum, acc) => sum + Number(acc.balance || 0), 0)
  );
  const monthlyAllowance = roundCurrency(Number(user.monthlyAllowance ?? 4000));

  // Automatic 1st-of-month rollover when a new month begins
  if (user.lastRolloverMonth && user.lastRolloverMonth !== currentMonth) {
    user.previousSavings = roundCurrency(Math.max(0, netBalance));
    user.currentMonthOpeningAllowance = 0;
    user.lastRolloverMonth = currentMonth;
    user.budgetSetupDate = null;
    await user.save();
  }

  let monthlyDeposited = 0;
  let monthlyWithdrawn = 0;
  let monthlySpent = 0;
  let savingsDeposited = 0;
  let savingsOut = 0;

  for (const tx of transactions) {
    const amt = Number(tx.amount || 0);
    const source = tx.fundSource === 'savings' ? 'savings' : 'allowance';
    const txType = String(tx.type || '').toUpperCase();
    const txDate = new Date(tx.date);

    if (txDate < startOfMonth || txDate > endOfMonth) continue;

    if (txType === 'EXPENSE') {
      if (source === 'allowance') {
        monthlySpent = roundCurrency(monthlySpent + amt);
      } else {
        savingsOut = roundCurrency(savingsOut + amt);
      }
    } else if (txType === 'WITHDRAWAL' || txType === 'WITHDRAW' || txType === 'CASH_WITHDRAW') {
      // Withdrawals from any wallet always reduce Current Month Allowance (never spending or savings)
      monthlyWithdrawn = roundCurrency(monthlyWithdrawn + amt);
    } else if (txType === 'DEPOSIT' || txType === 'CASH_ADD') {
      if (source === 'allowance') {
        monthlyDeposited = roundCurrency(monthlyDeposited + amt);
      } else {
        savingsDeposited = roundCurrency(savingsDeposited + amt);
      }
    }
  }

  const baseAllowance = roundCurrency(
    Number(user.currentMonthOpeningAllowance || 0)
  );
  const previousSavings = roundCurrency(Number(user.previousSavings || 0));

  const monthlyTotal = roundCurrency(
    baseAllowance + monthlyDeposited - monthlyWithdrawn
  );
  const monthlyLeft = roundCurrency(monthlyTotal - monthlySpent);

  const realSavings = !user.lastRolloverMonth
    ? roundCurrency(Math.max(0, netBalance - Math.max(0, monthlyLeft)))
    : roundCurrency(
        Math.max(
          0,
          previousSavings +
            savingsDeposited -
            savingsOut +
            (monthlyLeft < 0 ? monthlyLeft : 0)
        )
      );
  const combinedAvailable = roundCurrency(Math.max(0, monthlyLeft) + realSavings);

  return {
    monthlyAllowance,
    baseAllowance,
    monthlyDeposited,
    monthlyWithdrawn,
    monthlyTotal,
    monthlySpent,
    monthlyLeft,
    savingsDeposited,
    savingsOut,
    realSavings,
    previousSavings,
    currentMonthOpeningAllowance: baseAllowance,
    combinedAvailable,
  };
}

export async function getBudgetSummary(req, res, next) {
  try {
    const budgetSummary = await computeBudgetSummary(req.user);
    res.status(200).json({ budgetSummary });
  } catch (error) {
    next(error);
  }
}

export async function getAnalyticsSummary(req, res, next) {
  try {
    const period = (req.query.period || 'monthly').toLowerCase();
    if (!VALID_PERIODS.includes(period)) {
      return res.status(400).json({
        message: 'Invalid period. Use daily, weekly, or monthly.',
      });
    }

    const monthParam = req.query.month ? String(req.query.month).trim() : '';
    if (monthParam && !/^\d{4}-(0[1-9]|1[0-2])$/.test(monthParam)) {
      return res.status(400).json({
        message: 'Invalid month format. Use YYYY-MM (e.g., 2026-11).',
      });
    }

    const effectivePeriod = monthParam ? 'monthly' : period;
    const { startDate, endDate, days, month } = getPeriodRange(
      effectivePeriod,
      monthParam
    );

    const [accounts, transactions] = await Promise.all([
      Account.find({ userId: req.user._id }).lean(),
      Transaction.find({
        userId: req.user._id,
        type: { $in: ['EXPENSE', 'DEPOSIT'] },
        date: { $gte: startDate, $lte: endDate },
      }).lean(),
    ]);

    const netTotal = roundCurrency(
      accounts.reduce((sum, acc) => sum + Number(acc.balance || 0), 0)
    );

    let totalSpent = 0;
    let totalDeposited = 0;
    const trendMap = new Map();
    const categoryMap = new Map();

    for (let i = 0; i < days; i++) {
      const d = new Date(startDate);
      d.setUTCDate(startDate.getUTCDate() + i);
      const key = toDateKey(d);
      trendMap.set(key, {
        date: key,
        label: formatDayLabel(d),
        totalSpent: 0,
      });
    }

    for (const tx of transactions) {
      const amt = Number(tx.amount || 0);
      if (tx.type === 'DEPOSIT') {
        totalDeposited = roundCurrency(totalDeposited + amt);
        continue;
      }

      if (tx.type === 'EXPENSE') {
        totalSpent = roundCurrency(totalSpent + amt);

        const dateKey = toDateKey(new Date(tx.date));
        if (trendMap.has(dateKey)) {
          const entry = trendMap.get(dateKey);
          entry.totalSpent = roundCurrency(entry.totalSpent + amt);
        }

        const cat = tx.category || 'General';
        categoryMap.set(cat, roundCurrency((categoryMap.get(cat) || 0) + amt));
      }
    }

    const trend = Array.from(trendMap.values());

    const byCategory = Array.from(categoryMap.entries())
      .map(([category, total]) => ({
        category,
        total,
        percentage:
          totalSpent > 0 ? Math.round((total / totalSpent) * 1000) / 10 : 0,
      }))
      .sort((a, b) => b.total - a.total);

    const budgetSummary = await computeBudgetSummary(req.user, accounts);

    const topCategory = byCategory[0]?.category || 'None';

    res.status(200).json({
      period: effectivePeriod,
      month,
      netTotal,
      totalSpent,
      totalDeposited,
      topCategory,
      trend,
      byCategory,
      budgetSummary,
    });
  } catch (error) {
    next(error);
  }
}
