import Account from '../models/Account.js';
import Transaction from '../models/Transaction.js';
import {
  buildWalletSnapshots,
  isValidObjectId,
  parseDateInput,
  parseFundSource,
  parseNonNegativeAmount,
  parsePositiveAmount,
  roundCurrency,
} from '../middleware/validation.js';

const VALID_ACCOUNT_TYPES = ['BANK', 'WALLET', 'CASH'];

async function findUserAccount(accountId, userId) {
  if (!isValidObjectId(accountId)) {
    const err = new Error('Invalid account ID');
    err.statusCode = 400;
    throw err;
  }
  const account = await Account.findOne({ _id: accountId, userId });
  if (!account) {
    const err = new Error('Account not found');
    err.statusCode = 404;
    throw err;
  }
  return account;
}

export async function getAccounts(req, res, next) {
  try {
    const accounts = await Account.find({ userId: req.user._id }).sort({ createdAt: 1 });
    const netTotal = roundCurrency(
      accounts.reduce((sum, acc) => sum + Number(acc.balance || 0), 0)
    );

    res.status(200).json({ accounts, netTotal });
  } catch (error) {
    next(error);
  }
}

export async function createAccount(req, res, next) {
  try {
    const { name, type, balance, color } = req.body;

    if (!name?.trim()) {
      return res.status(400).json({ message: 'Account name is required' });
    }

    const normalizedType = type?.toUpperCase();
    if (!VALID_ACCOUNT_TYPES.includes(normalizedType)) {
      return res.status(400).json({
        message: 'Account type must be BANK, WALLET, or CASH',
      });
    }

    const startingBalance = parseNonNegativeAmount(balance);
    if (startingBalance === null) {
      return res.status(400).json({
        message: 'Starting balance must be a non-negative number',
      });
    }

    const defaultColor =
      normalizedType === 'CASH'
        ? '#10b981'
        : normalizedType === 'WALLET'
          ? '#0ea5e9'
          : '#4f46e5';

    const account = await Account.create({
      userId: req.user._id,
      name: name.trim(),
      type: normalizedType,
      balance: startingBalance,
      color: color?.trim() || defaultColor,
    });

    res.status(201).json({ account });
  } catch (error) {
    next(error);
  }
}

export async function depositToAccount(req, res, next) {
  try {
    const amount = parsePositiveAmount(req.body.amount);
    if (amount === null) {
      return res.status(400).json({
        message: 'Deposit amount must be greater than 0',
      });
    }

    const parsedDate = parseDateInput(req.body.date);
    if (!parsedDate) {
      return res.status(400).json({ message: 'Invalid date format' });
    }

    const fundSource = parseFundSource(req.body.fundSource);
    if (!fundSource) {
      return res.status(400).json({
        message: 'fundSource must be allowance or savings',
      });
    }

    const account = await findUserAccount(req.params.id, req.user._id);
    const {
      beforeWallets,
      afterWallets,
      totalBalanceBefore,
      totalBalanceAfter,
    } = await buildWalletSnapshots(Account, req.user._id, {
      [String(account._id)]: amount,
    });

    account.balance = roundCurrency(account.balance + amount);
    await account.save();

    const transaction = await Transaction.create({
      userId: req.user._id,
      accountId: account._id,
      type: 'DEPOSIT',
      amount,
      fundSource,
      category: req.body.category?.trim() || 'Deposit',
      description: req.body.description?.trim() || `Deposit to ${account.name}`,
      date: parsedDate,
      time: typeof req.body.time === 'string' ? req.body.time.trim() : '',
      totalBalanceBefore,
      totalBalanceAfter,
      walletSnapshots: {
        before: beforeWallets,
        after: afterWallets,
      },
    });

    res.status(200).json({ account, transaction });
  } catch (error) {
    next(error);
  }
}

export async function withdrawFromAccount(req, res, next) {
  try {
    const amount = parsePositiveAmount(req.body.amount);
    if (amount === null) {
      return res.status(400).json({
        message: 'Withdrawal amount must be greater than 0',
      });
    }

    const parsedDate = parseDateInput(req.body.date);
    if (!parsedDate) {
      return res.status(400).json({ message: 'Invalid date format' });
    }

    const fundSource = parseFundSource(req.body.fundSource);
    if (!fundSource) {
      return res.status(400).json({
        message: 'fundSource must be allowance or savings',
      });
    }

    const account = await findUserAccount(req.params.id, req.user._id);

    if (account.balance < amount) {
      return res.status(400).json({
        message: 'Insufficient funds in this account',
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

    const transaction = await Transaction.create({
      userId: req.user._id,
      accountId: account._id,
      type: 'WITHDRAWAL',
      amount,
      fundSource,
      category: req.body.category?.trim() || 'Withdrawal',
      description: req.body.description?.trim() || `Withdrawal from ${account.name}`,
      date: parsedDate,
      time: typeof req.body.time === 'string' ? req.body.time.trim() : '',
      totalBalanceBefore,
      totalBalanceAfter,
      walletSnapshots: {
        before: beforeWallets,
        after: afterWallets,
      },
    });

    res.status(200).json({ account, transaction });
  } catch (error) {
    next(error);
  }
}

export async function transferBetweenAccounts(req, res, next) {
  try {
    const { fromAccountId, toAccountId, description, date } = req.body;

    if (!fromAccountId || !toAccountId) {
      return res.status(400).json({
        message: 'Both fromAccountId and toAccountId are required',
      });
    }

    if (String(fromAccountId) === String(toAccountId)) {
      return res.status(400).json({
        message: 'Source and destination accounts must be different',
      });
    }

    const amount = parsePositiveAmount(req.body.amount);
    if (amount === null) {
      return res.status(400).json({
        message: 'Transfer amount must be greater than 0',
      });
    }

    const parsedDate = parseDateInput(date);
    if (!parsedDate) {
      return res.status(400).json({ message: 'Invalid date format' });
    }

    const [fromAccount, toAccount] = await Promise.all([
      findUserAccount(fromAccountId, req.user._id),
      findUserAccount(toAccountId, req.user._id),
    ]);

    if (fromAccount.balance < amount) {
      return res.status(400).json({
        message: 'Insufficient funds in source account',
      });
    }

    const {
      beforeWallets,
      afterWallets,
      totalBalanceBefore,
      totalBalanceAfter,
    } = await buildWalletSnapshots(Account, req.user._id, {
      [String(fromAccount._id)]: -amount,
      [String(toAccount._id)]: amount,
    });

    fromAccount.balance = roundCurrency(fromAccount.balance - amount);
    toAccount.balance = roundCurrency(toAccount.balance + amount);

    await Promise.all([fromAccount.save(), toAccount.save()]);

    const transaction = await Transaction.create({
      userId: req.user._id,
      accountId: fromAccount._id,
      toAccountId: toAccount._id,
      type: 'TRANSFER',
      amount,
      category: 'Transfer',
      description:
        description?.trim() || `Transfer from ${fromAccount.name} to ${toAccount.name}`,
      date: parsedDate,
      time: typeof req.body.time === 'string' ? req.body.time.trim() : '',
      totalBalanceBefore,
      totalBalanceAfter,
      walletSnapshots: {
        before: beforeWallets,
        after: afterWallets,
      },
    });

    res.status(200).json({ fromAccount, toAccount, transaction });
  } catch (error) {
    next(error);
  }
}

export async function deleteAccount(req, res, next) {
  try {
    const account = await findUserAccount(req.params.id, req.user._id);
    await account.deleteOne();

    res.status(200).json({
      message: 'Account deleted',
      id: account._id,
    });
  } catch (error) {
    next(error);
  }
}

export async function getAccountTransactions(req, res, next) {
  try {
    const transactions = await Transaction.find({
      userId: req.user._id,
      type: { $in: ['DEPOSIT', 'WITHDRAWAL', 'TRANSFER'] },
    })
      .populate('accountId', 'name type')
      .populate('toAccountId', 'name type')
      .sort({ date: -1, createdAt: -1 })
      .limit(20);

    res.status(200).json({ transactions });
  } catch (error) {
    next(error);
  }
}

