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

