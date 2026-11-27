import mongoose from 'mongoose';

const accountSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: [true, 'Account name is required'],
      trim: true,
    },
    type: {
      type: String,
      enum: {
        values: ['BANK', 'WALLET', 'CASH'],
        message: 'Account type must be BANK, WALLET, or CASH',
      },
      required: [true, 'Account type is required'],
    },
    balance: {
      type: Number,
      default: 0,
      min: [0, 'Balance cannot be negative'],
    },
    color: {
      type: String,
      default: '#4f46e5',
      trim: true,
    },
  },
  { timestamps: true }
);

const Account = mongoose.model('Account', accountSchema);
export default Account;

