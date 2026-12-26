import mongoose from 'mongoose';

const transactionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    accountId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Account',
      required: [true, 'Account is required'],
    },
    toAccountId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Account',
      default: null,
    },
    type: {
      type: String,
      enum: {
        values: ['EXPENSE', 'DEPOSIT', 'WITHDRAWAL', 'TRANSFER'],
        message: 'Transaction type must be EXPENSE, DEPOSIT, WITHDRAWAL, or TRANSFER',
      },
      required: [true, 'Transaction type is required'],
    },
    amount: {
      type: Number,
      required: [true, 'Amount is required'],
      min: [0.01, 'Amount must be greater than 0'],
    },
    category: {
      type: String,
      default: 'General',
      trim: true,
    },
    fundSource: {
      type: String,
      enum: {
        values: ['allowance', 'savings', 'home'],
        message: 'fundSource must be allowance, savings, or home',
      },
      default: 'allowance',
    },
    description: {
      type: String,
      trim: true,
      default: '',
    },
    kind: {
      type: String,
      trim: true,
      default: '',
    },
    note: {
      type: String,
      trim: true,
      default: '',
    },
    date: {
      type: Date,
      default: Date.now,
    },
    time: {
      type: String,
      trim: true,
      default: '',
    },
    totalBalanceBefore: {
      type: Number,
      default: null,
    },
    totalBalanceAfter: {
      type: Number,
      default: null,
    },
    walletSnapshots: {
      type: {
        before: [
          {
            accountId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account' },
            name: String,
            type: { type: String },
            balance: Number,
          },
        ],
        after: [
          {
            accountId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account' },
            name: String,
            type: { type: String },
            balance: Number,
          },
        ],
      },
      default: null,
    },
  },
  { timestamps: true }
);

transactionSchema.index({ userId: 1, type: 1, date: -1 });

const Transaction = mongoose.model('Transaction', transactionSchema);
export default Transaction;

