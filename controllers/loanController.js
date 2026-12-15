import Account from '../models/Account.js';
import Loan from '../models/Loan.js';
import Transaction from '../models/Transaction.js';
import {
  buildWalletSnapshots,
  isValidObjectId,
  parseDateInput,
  parseFundSource,
  parsePositiveAmount,
  roundCurrency,
} from '../middleware/validation.js';

async function resolveTargetAccount(walletId, userId) {
  if (walletId) {
    if (!isValidObjectId(walletId)) {
      const err = new Error('Invalid walletId');
      err.statusCode = 400;
      throw err;
    }
    const account = await Account.findOne({ _id: walletId, userId });
    if (!account) {
      const err = new Error('Selected account not found');
      err.statusCode = 404;
      throw err;
    }
    return account;
  }

  const cashAccount = await Account.findOne({ userId, type: 'CASH' }).sort({
    createdAt: 1,
  });
  if (!cashAccount) {
    const err = new Error('Physical Cash account not found');
    err.statusCode = 404;
    throw err;
  }
  return cashAccount;
}

export async function getLoans(req, res, next) {
  try {
    const loans = await Loan.find({ user: req.user._id })
      .populate('walletId', 'name type')
      .sort({ date: -1, createdAt: -1 });

    let totalToReceive = 0;
    let totalToPay = 0;

    for (const loan of loans) {
      if (loan.status === 'settled') continue;
      const remaining = roundCurrency(
        Math.max(0, Number(loan.amount || 0) - Number(loan.paidAmount || 0))
      );
      if (loan.type === 'given') {
        totalToReceive = roundCurrency(totalToReceive + remaining);
      } else if (loan.type === 'taken') {
        totalToPay = roundCurrency(totalToPay + remaining);
      }
    }

    res.status(200).json({
      loans,
      summary: {
        totalToReceive,
        totalToPay,
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function createLoan(req, res, next) {
  try {
    const { type, personName, walletId, note, date, dueDate } = req.body;

    if (!['given', 'taken'].includes(type)) {
      return res.status(400).json({
        message: 'Loan type must be given or taken',
      });
    }

    if (!personName?.trim()) {
      return res.status(400).json({ message: 'Person name is required' });
    }

    const amount = parsePositiveAmount(req.body.amount);
    if (amount === null) {
      return res.status(400).json({
        message: 'Loan amount must be greater than 0',
      });
    }

    const fundSource = parseFundSource(req.body.fundSource);
    if (!fundSource) {
      return res.status(400).json({
        message: 'fundSource must be allowance or savings',
      });
    }

    const parsedDate = parseDateInput(date);
    if (!parsedDate) {
      return res.status(400).json({ message: 'Invalid date format' });
    }

    let parsedDueDate = null;
    if (dueDate) {
      parsedDueDate = parseDateInput(dueDate);
      if (!parsedDueDate) {
        return res.status(400).json({ message: 'Invalid dueDate format' });
      }
    }

    const account = await resolveTargetAccount(walletId, req.user._id);

    if (type === 'given' && account.balance < amount) {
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
      [String(account._id)]: type === 'given' ? -amount : amount,
    });

    if (type === 'given') {
      account.balance = roundCurrency(account.balance - amount);
    } else {
      account.balance = roundCurrency(account.balance + amount);
    }

    await account.save();

    const cleanPerson = personName.trim();
    const transaction = await Transaction.create({
      userId: req.user._id,
      accountId: account._id,
      type: type === 'given' ? 'WITHDRAWAL' : 'DEPOSIT',
      amount,
      fundSource,
      category: 'Loan',
      description:
        type === 'given'
          ? `Loan given to ${cleanPerson}`
          : `Loan taken from ${cleanPerson}`,
      date: parsedDate,
      time: typeof req.body.time === 'string' ? req.body.time.trim() : '',
      totalBalanceBefore,
      totalBalanceAfter,
      walletSnapshots: {
        before: beforeWallets,
        after: afterWallets,
      },
    });

    const loan = await Loan.create({
      user: req.user._id,
      type,
      personName: cleanPerson,
      amount,
      paidAmount: 0,
      walletId: account._id,
      fundSource,
      note: note?.trim() || '',
      date: parsedDate,
      dueDate: parsedDueDate,
      status: 'pending',
    });

    await loan.populate('walletId', 'name type');

    res.status(201).json({ loan, account, transaction });
  } catch (error) {
    next(error);
  }
}

export async function repayLoan(req, res, next) {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(400).json({ message: 'Invalid loan ID' });
    }

    const loan = await Loan.findOne({ _id: id, user: req.user._id });
    if (!loan) {
      return res.status(404).json({ message: 'Loan not found' });
    }

    const amount = parsePositiveAmount(req.body.amount);
    if (amount === null) {
      return res.status(400).json({
        message: 'Repayment amount must be greater than 0',
      });
    }

    const remaining = roundCurrency(loan.amount - loan.paidAmount);
    if (remaining <= 0 || loan.status === 'settled') {
      return res.status(400).json({ message: 'This loan is already settled' });
    }

    if (amount > remaining) {
      return res.status(400).json({
        message: `Repayment amount cannot exceed remaining balance (${remaining})`,
      });
    }

    const parsedDate = parseDateInput(req.body.date);
    if (!parsedDate) {
      return res.status(400).json({ message: 'Invalid date format' });
    }

    const account = await resolveTargetAccount(
      req.body.walletId !== undefined ? req.body.walletId : loan.walletId,
      req.user._id
    );

    if (loan.type === 'taken' && account.balance < amount) {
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
      [String(account._id)]: loan.type === 'given' ? amount : -amount,
    });

    if (loan.type === 'given') {
      account.balance = roundCurrency(account.balance + amount);
    } else {
      account.balance = roundCurrency(account.balance - amount);
    }

    await account.save();

    loan.paidAmount = roundCurrency(loan.paidAmount + amount);
    loan.status = loan.paidAmount >= loan.amount ? 'settled' : 'partial';
    loan.repayments.push({
      amount,
      walletId: account._id,
      date: parsedDate,
      note: req.body.note?.trim() || '',
    });

    await loan.save();

    const transaction = await Transaction.create({
      userId: req.user._id,
      accountId: account._id,
      type: loan.type === 'given' ? 'DEPOSIT' : 'WITHDRAWAL',
      amount,
      fundSource: loan.fundSource || 'allowance',
      category: 'Loan',
      description:
        loan.type === 'given'
          ? `Loan repayment from ${loan.personName}`
          : `Loan repayment to ${loan.personName}`,
      date: parsedDate,
      time: typeof req.body.time === 'string' ? req.body.time.trim() : '',
      totalBalanceBefore,
      totalBalanceAfter,
      walletSnapshots: {
        before: beforeWallets,
        after: afterWallets,
      },
    });

    await loan.populate('walletId', 'name type');

    res.status(200).json({ loan, account, transaction });
  } catch (error) {
    next(error);
  }
}

export async function deleteLoan(req, res, next) {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(400).json({ message: 'Invalid loan ID' });
    }

    const loan = await Loan.findOne({ _id: id, user: req.user._id });
    if (!loan) {
      return res.status(404).json({ message: 'Loan not found' });
    }

    await loan.deleteOne();

    res.status(200).json({
      message: 'Loan deleted',
      id: loan._id,
    });
  } catch (error) {
    next(error);
  }
}
