import mongoose from 'mongoose';

export function roundCurrency(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

export function parsePositiveAmount(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) {
    return null;
  }
  const rounded = roundCurrency(num);
  return rounded >= 0.01 ? rounded : null;
}

export function parseNonNegativeAmount(value) {
  if (value === undefined || value === null || value === '') {
    return 0;
  }
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) {
    return null;
  }
  return roundCurrency(num);
}

export function isValidObjectId(id) {
  return mongoose.Types.ObjectId.isValid(id);
}

const VALID_FUND_SOURCES = ['allowance', 'savings'];

export function parseFundSource(value) {
  if (value === undefined || value === null || value === '') {
    return 'allowance';
  }
  const normalized = String(value).trim().toLowerCase();
  return VALID_FUND_SOURCES.includes(normalized) ? normalized : null;
}

export function parseDateInput(value) {
  if (!value) return new Date();
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return parsed;
}

export async function getUserTotalBalance(AccountModel, userId) {
  const accounts = await AccountModel.find({ userId }).select('balance').lean();
  return roundCurrency(
    accounts.reduce((sum, acc) => sum + Number(acc.balance || 0), 0)
  );
}

/**
 * Snapshot all user accounts sorted by createdAt: 1 before and after applying
 * balance deltas keyed by account ID string.
 */
export async function buildWalletSnapshots(AccountModel, userId, deltasById = {}) {
  const accounts = await AccountModel.find({ userId })
    .sort({ createdAt: 1 })
    .select('_id name type balance')
    .lean();

  const beforeWallets = accounts.map((acc) => ({
    accountId: acc._id,
    name: acc.name,
    type: acc.type,
    balance: roundCurrency(acc.balance),
  }));

  const afterWallets = beforeWallets.map((w) => {
    const delta = Number(deltasById[String(w.accountId)] || 0);
    return {
      ...w,
      balance: roundCurrency(w.balance + delta),
    };
  });

  const totalBalanceBefore = roundCurrency(
    beforeWallets.reduce((sum, w) => sum + w.balance, 0)
  );
  const totalBalanceAfter = roundCurrency(
    afterWallets.reduce((sum, w) => sum + w.balance, 0)
  );

  return {
    beforeWallets,
    afterWallets,
    totalBalanceBefore,
    totalBalanceAfter,
  };
}

