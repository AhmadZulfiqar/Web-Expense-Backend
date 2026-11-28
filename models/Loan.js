import mongoose from 'mongoose';

const repaymentSchema = new mongoose.Schema(
  {
    amount: {
      type: Number,
      required: true,
      min: [0.01, 'Repayment amount must be greater than 0'],
    },
    walletId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Account',
      default: null,
    },
    date: {
      type: Date,
      default: Date.now,
    },
    note: {
      type: String,
      trim: true,
      default: '',
    },
  },
  { _id: false }
);

const loanSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    type: {
      type: String,
      enum: {
        values: ['given', 'taken'],
        message: 'Loan type must be given or taken',
      },
      required: [true, 'Loan type is required'],
    },
    personName: {
      type: String,
      required: [true, 'Person name is required'],
      trim: true,
    },
    amount: {
      type: Number,
      required: [true, 'Amount is required'],
      min: [0.01, 'Amount must be greater than 0'],
    },
    paidAmount: {
      type: Number,
      default: 0,
      min: [0, 'Paid amount cannot be negative'],
    },
    walletId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Account',
      default: null,
    },
    fundSource: {
      type: String,
      enum: ['allowance', 'savings'],
      default: 'allowance',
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
    dueDate: {
      type: Date,
      default: null,
    },
    status: {
      type: String,
      enum: ['pending', 'partial', 'settled'],
      default: 'pending',
    },
    repayments: {
      type: [repaymentSchema],
      default: [],
    },
  },
  { timestamps: true }
);

loanSchema.index({ user: 1, status: 1, date: -1 });

const Loan = mongoose.model('Loan', loanSchema);
export default Loan;
