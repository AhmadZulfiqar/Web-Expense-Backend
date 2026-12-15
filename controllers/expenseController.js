import Account from '../models/Account.js';
import Transaction from '../models/Transaction.js';
import {
  buildWalletSnapshots,
  isValidObjectId,
  parseDateInput,
  parseFundSource,
  parsePositiveAmount,
  roundCurrency,
} from '../middleware/validation.js';

export async function getExpenses(req, res, next) {
  try {
    const { startDate, endDate, accountId, category } = req.query;
    const filter = {
      userId: req.user._id,
      type: 'EXPENSE',
    };

    if (accountId) {
      if (!isValidObjectId(accountId)) {
        return res.status(400).json({ message: 'Invalid accountId filter' });
      }
      filter.accountId = accountId;
    }

    if (category) {
      filter.category = category.trim();
    }

    if (startDate || endDate) {
      filter.date = {};
      if (startDate) {
        const start = new Date(startDate);
        if (Number.isNaN(start.getTime())) {
          return res.status(400).json({ message: 'Invalid startDate' });
        }
        filter.date.$gte = start;
      }
      if (endDate) {
        const end = new Date(endDate);
        if (Number.isNaN(end.getTime())) {
          return res.status(400).json({ message: 'Invalid endDate' });
        }
        if (/^\d{4}-\d{2}-\d{2}$/.test(String(endDate).trim())) {
          end.setUTCHours(23, 59, 59, 999);
        }
        filter.date.$lte = end;
      }
    }

    const expenses = await Transaction.find(filter)
      .populate('accountId', 'name type')
      .sort({ date: -1, createdAt: -1 });

    res.status(200).json({ expenses, count: expenses.length });
  } catch (error) {
    next(error);
  }
}

export async function createExpense(req, res, next) {
  try {
    const { accountId, category, description, date } = req.body;

    const amount = parsePositiveAmount(req.body.amount);
    if (amount === null) {
      return res.status(400).json({
        message: 'Expense amount must be greater than 0',
      });
    }

    if (!accountId || !isValidObjectId(accountId)) {
      return res.status(400).json({ message: 'Valid accountId is required' });
    }

    const parsedDate = parseDateInput(date);
    if (!parsedDate) {
      return res.status(400).json({ message: 'Invalid date format' });
    }

    const fundSource = parseFundSource(req.body.fundSource);
    if (!fundSource) {
      return res.status(400).json({
        message: 'fundSource must be allowance or savings',
      });
    }

    const account = await Account.findOne({ _id: accountId, userId: req.user._id });
    if (!account) {
      return res.status(404).json({ message: 'Account not found' });
    }

    if (account.balance < amount) {
      return res.status(400).json({
        message: 'Insufficient balance in selected account',
      });
    }

    const {
      beforeWallets,
      afterWallets,
      totalBalanceBefore,
      totalBalanceAfter,
    } = await buildWalletSnapshots(Account, req.user._id, {
      [String(account._id)]: -amount,
    });

    account.balance = roundCurrency(account.balance - amount);
    await account.save();

    const expense = await Transaction.create({
      userId: req.user._id,
      accountId: account._id,
      type: 'EXPENSE',
      amount,
      fundSource,
      category: category?.trim() || 'General',
      description: description?.trim() || '',
      date: parsedDate,
      time: typeof req.body.time === 'string' ? req.body.time.trim() : '',
      totalBalanceBefore,
      totalBalanceAfter,
      walletSnapshots: {
        before: beforeWallets,
        after: afterWallets,
      },
    });

    await expense.populate('accountId', 'name type');

    res.status(201).json({ expense, account });
  } catch (error) {
    next(error);
  }
}

export async function updateExpense(req, res, next) {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(400).json({ message: 'Invalid expense ID' });
    }

    const existing = await Transaction.findOne({
      _id: id,
      userId: req.user._id,
      type: 'EXPENSE',
    });

    if (!existing) {
      return res.status(404).json({ message: 'Expense not found' });
    }

    const newAmount =
      req.body.amount !== undefined
        ? parsePositiveAmount(req.body.amount)
        : existing.amount;

    if (newAmount === null) {
      return res.status(400).json({
        message: 'Expense amount must be greater than 0',
      });
    }

    const newAccountId = req.body.accountId ?? existing.accountId;
    if (!isValidObjectId(newAccountId)) {
      return res.status(400).json({ message: 'Invalid accountId' });
    }

    let newDate = existing.date;
    if (req.body.date !== undefined) {
      newDate = parseDateInput(req.body.date);
      if (!newDate) {
        return res.status(400).json({ message: 'Invalid date format' });
      }
    }

    const sameAccount = String(newAccountId) === String(existing.accountId);

    if (sameAccount) {
      const account = await Account.findOne({
        _id: existing.accountId,
        userId: req.user._id,
      });

      if (!account) {
        return res.status(404).json({ message: 'Linked account not found' });
      }

      const delta = roundCurrency(newAmount - existing.amount);
      if (delta > 0 && account.balance < delta) {
        return res.status(400).json({
          message: 'Insufficient balance in account for increased amount',
        });
      }

      account.balance = roundCurrency(account.balance - delta);
      await account.save();
    } else {
      const [oldAccount, newAccount] = await Promise.all([
        Account.findOne({ _id: existing.accountId, userId: req.user._id }),
        Account.findOne({ _id: newAccountId, userId: req.user._id }),
      ]);

      if (!newAccount) {
        return res.status(404).json({ message: 'Target account not found' });
      }

      if (newAccount.balance < newAmount) {
        return res.status(400).json({
          message: 'Insufficient balance in target account',
        });
      }

      if (oldAccount) {
        oldAccount.balance = roundCurrency(oldAccount.balance + existing.amount);
        await oldAccount.save();
      }

      newAccount.balance = roundCurrency(newAccount.balance - newAmount);
      await newAccount.save();
    }

    existing.amount = newAmount;
    existing.accountId = newAccountId;
    existing.date = newDate;
    if (existing.walletSnapshots?.before?.length) {
      const updatedAfter = existing.walletSnapshots.before.map((w) => {
        const baseBalance = roundCurrency(w.balance);
        if (String(w.accountId) === String(newAccountId)) {
          return {
            accountId: w.accountId,
            name: w.name,
            type: w.type,
            balance: roundCurrency(baseBalance - newAmount),
          };
        }
        return {
          accountId: w.accountId,
          name: w.name,
          type: w.type,
          balance: baseBalance,
        };
      });
      existing.walletSnapshots = {
        before: existing.walletSnapshots.before,
        after: updatedAfter,
      };
      const beforeSum = roundCurrency(
        existing.walletSnapshots.before.reduce((sum, w) => sum + Number(w.balance || 0), 0)
      );
      existing.totalBalanceBefore =
        existing.totalBalanceBefore !== null && existing.totalBalanceBefore !== undefined
          ? existing.totalBalanceBefore
          : beforeSum;
      existing.totalBalanceAfter = roundCurrency(existing.totalBalanceBefore - newAmount);
    } else if (existing.totalBalanceBefore !== null && existing.totalBalanceBefore !== undefined) {
      existing.totalBalanceAfter = roundCurrency(existing.totalBalanceBefore - newAmount);
    }

    if (req.body.category !== undefined) {
      existing.category = req.body.category?.trim() || 'General';
    }
    if (req.body.description !== undefined) {
      existing.description = req.body.description?.trim() || '';
    }
    if (req.body.time !== undefined) {
      existing.time = typeof req.body.time === 'string' ? req.body.time.trim() : '';
    }
    if (req.body.fundSource !== undefined) {
      const parsedSource = parseFundSource(req.body.fundSource);
      if (!parsedSource) {
        return res.status(400).json({
          message: 'fundSource must be allowance or savings',
        });
      }
      existing.fundSource = parsedSource;
    }

    await existing.save();
    await existing.populate('accountId', 'name type');

    res.status(200).json({ expense: existing });
  } catch (error) {
    next(error);
  }
}

export async function deleteExpense(req, res, next) {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(400).json({ message: 'Invalid expense ID' });
    }

    const expense = await Transaction.findOne({
      _id: id,
      userId: req.user._id,
      type: 'EXPENSE',
    });

    if (!expense) {
      return res.status(404).json({ message: 'Expense not found' });
    }

    const account = await Account.findOne({
      _id: expense.accountId,
      userId: req.user._id,
    });

    if (account) {
      account.balance = roundCurrency(account.balance + expense.amount);
      await account.save();
    }

    await expense.deleteOne();

    res.status(200).json({
      message: 'Expense deleted and balance refunded',
      id: expense._id,
    });
  } catch (error) {
    next(error);
  }
}

