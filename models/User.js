import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Name is required'],
      trim: true,
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^\S+@\S+\.\S+$/, 'Please provide a valid email address'],
    },
    password: {
      type: String,
      required: [
        function () {
          return !this.googleId;
        },
        'Password is required',
      ],
      minlength: [6, 'Password must be at least 6 characters'],
      select: false,
    },
    googleId: {
      type: String,
      default: null,
      unique: true,
      sparse: true,
    },
    avatar: {
      type: String,
      default: '',
    },
    monthlyAllowance: {
      type: Number,
      default: 4000,
      min: [0, 'Monthly allowance cannot be negative'],
    },
    previousSavings: {
      type: Number,
      default: 0,
      min: [0, 'Previous savings cannot be negative'],
    },
    currentMonthOpeningAllowance: {
      type: Number,
      default: 0,
      min: [0, 'Opening allowance cannot be negative'],
    },
    lastRolloverMonth: {
      type: String,
      default: '',
    },
    budgetSetupDate: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

userSchema.pre('save', async function () {
  if (!this.password || !this.isModified('password')) return;
  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(this.password, salt);
});

userSchema.methods.matchPassword = async function (enteredPassword) {
  if (!this.password) return false;
  return bcrypt.compare(enteredPassword, this.password);
};

const User = mongoose.model('User', userSchema);
export default User;

