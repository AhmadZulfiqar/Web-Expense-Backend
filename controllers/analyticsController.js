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

function getPeriodRange(period) {
  const now = new Date();
  const endDate = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999)
  );

  let days = 1;
  if (period === 'weekly') days = 7;
  if (period === 'monthly') days = 30;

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

  return { startDate, endDate, days };
}

export async function getAnalyticsSummary(req, res, next) {
  try {
    const period = (req.query.period || 'monthly').toLowerCase();
    if (!VALID_PERIODS.includes(period)) {
      return res.status(400).json({
        message: 'Invalid period. Use daily, weekly, or monthly.',
      });
    }

    const { startDate, endDate, days } = getPeriodRange(period);

    const [accounts, transactions] = await Promise.all([
      Account.find({ userId: req.user._id }),
      Transaction.find({
        userId: req.user._id,
        type: { $in: ['EXPENSE', 'DEPOSIT'] },
        date: { $gte: startDate, $lte: endDate },
      }),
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

    res.status(200).json({
      period,
      netTotal,
      totalSpent,
      totalDeposited,
      trend,
      byCategory,
    });
  } catch (error) {
    next(error);
  }
}
