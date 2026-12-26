import jwt from 'jsonwebtoken';
import { OAuth2Client } from 'google-auth-library';
import {
  getUserTotalBalance,
  parseNonNegativeAmount,
  roundCurrency,
} from '../middleware/validation.js';
import Account from '../models/Account.js';
import User from '../models/User.js';

function generateToken(userId) {
  return jwt.sign({ id: userId }, process.env.JWT_SECRET, {
    expiresIn: '7d',
  });
}

export async function register(req, res, next) {
  try {
    const { name, email, password } = req.body;

    if (!name?.trim() || !email?.trim() || !password) {
      return res.status(400).json({
        message: 'Name, email, and password are required',
      });
    }

    if (password.length < 6) {
      return res.status(400).json({
        message: 'Password must be at least 6 characters',
      });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const existingUser = await User.findOne({ email: normalizedEmail });
    if (existingUser) {
      return res.status(409).json({
        message: 'An account with that email already exists',
      });
    }

    const user = await User.create({
      name: name.trim(),
      email: normalizedEmail,
      password,
    });

    const defaultAccount = await Account.create({
      userId: user._id,
      name: 'Physical Cash',
      type: 'CASH',
      balance: 0,
      color: '#10b981',
    });

    const token = generateToken(user._id);

    res.status(201).json({
      token,
      user: {
        _id: user._id,
        name: user.name,
        email: user.email,
        avatar: user.avatar || '',
        monthlyAllowance: user.monthlyAllowance ?? 4000,
      },
      defaultAccount,
    });
  } catch (error) {
    next(error);
  }
}

export async function login(req, res, next) {
  try {
    const { email, password } = req.body;

    if (!email?.trim() || !password) {
      return res.status(400).json({
        message: 'Email and password are required',
      });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const user = await User.findOne({ email: normalizedEmail }).select('+password');

    if (!user) {
      return res.status(401).json({
        message: 'Invalid email or password',
      });
    }

    if (!user.password) {
      return res.status(400).json({
        message: 'This account uses Google Sign-In. Please tap Continue with Google.',
      });
    }

    if (!(await user.matchPassword(password))) {
      return res.status(401).json({
        message: 'Invalid email or password',
      });
    }

    const token = generateToken(user._id);

    res.status(200).json({
      token,
      user: {
        _id: user._id,
        name: user.name,
        email: user.email,
        avatar: user.avatar || '',
        monthlyAllowance: user.monthlyAllowance ?? 4000,
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function googleAuth(req, res, next) {
  try {
    const { idToken } = req.body;

    if (!idToken) {
      return res.status(400).json({
        message: 'Google ID token is required',
      });
    }

    if (!process.env.GOOGLE_CLIENT_ID) {
      return res.status(500).json({
        message: 'Google authentication is not configured on the server',
      });
    }

    const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);
    let ticket;
    try {
      ticket = await client.verifyIdToken({
        idToken,
        audience: process.env.GOOGLE_CLIENT_ID,
      });
    } catch {
      return res.status(401).json({
        message: 'Invalid or expired Google token',
      });
    }

    const payload = ticket.getPayload();
    if (!payload || !payload.email || payload.email_verified !== true) {
      return res.status(401).json({
        message: 'Google account email is not verified',
      });
    }

    const email = payload.email.toLowerCase();
    const googleId = payload.sub;
    const picture = payload.picture || '';
    const displayName = payload.name?.trim() || email.split('@')[0];

    let user = await User.findOne({ googleId });

    if (!user) {
      user = await User.findOne({ email });
      if (user) {
        user.googleId = googleId;
        if (picture) {
          user.avatar = picture;
        }
        await user.save();
      }
    } else if (picture && user.avatar !== picture) {
      user.avatar = picture;
      await user.save();
    }

    if (!user) {
      user = await User.create({
        name: displayName,
        email,
        googleId,
        avatar: picture,
      });

      await Account.create({
        userId: user._id,
        name: 'Physical Cash',
        type: 'CASH',
        balance: 0,
        color: '#10b981',
      });
    }

    const token = generateToken(user._id);

    return res.status(200).json({
      token,
      user: {
        _id: user._id,
        name: user.name,
        email: user.email,
        avatar: user.avatar || '',
        monthlyAllowance: user.monthlyAllowance ?? 4000,
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function getMe(req, res) {
  const userObj =
    typeof req.user?.toObject === 'function' ? req.user.toObject() : req.user;
  res.status(200).json({
    user: {
      ...userObj,
      avatar: userObj?.avatar || '',
    },
  });
}

export async function updateBudgetSetup(req, res, next) {
  try {
    const {
      monthlyAllowance,
      previousSavings,
      currentMonthOpeningAllowance,
    } = req.body;

    const netBalance = await getUserTotalBalance(Account, req.user._id);

    if (previousSavings !== undefined) {
      const parsed = parseNonNegativeAmount(previousSavings);
      if (parsed === null) {
        return res.status(400).json({
          message: 'previousSavings must be a non-negative number',
        });
      }
      if (parsed > netBalance) {
        return res.status(400).json({
          message: `Previous month savings cannot be greater than your total wallet balance (PKR ${netBalance.toLocaleString()})`,
        });
      }
      req.user.previousSavings = roundCurrency(parsed);
    }

    if (monthlyAllowance !== undefined) {
      const parsed = parseNonNegativeAmount(monthlyAllowance);
      if (parsed === null) {
        return res.status(400).json({
          message: 'monthlyAllowance must be a non-negative number',
        });
      }
      req.user.monthlyAllowance = roundCurrency(parsed);
    }

    if (currentMonthOpeningAllowance !== undefined) {
      const parsed = parseNonNegativeAmount(currentMonthOpeningAllowance);
      if (parsed === null) {
        return res.status(400).json({
          message: 'currentMonthOpeningAllowance must be a non-negative number',
        });
      }
      req.user.currentMonthOpeningAllowance = roundCurrency(parsed);
    } else {
      req.user.currentMonthOpeningAllowance = 0;
    }

    const now = new Date();
    const currentMonth = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    req.user.lastRolloverMonth = currentMonth;
    req.user.budgetSetupDate = null;

    await req.user.save();

    res.status(200).json({
      netBalance,
      monthlyAllowance: req.user.monthlyAllowance,
      previousSavings: req.user.previousSavings,
      currentMonthOpeningAllowance: req.user.currentMonthOpeningAllowance,
      lastRolloverMonth: req.user.lastRolloverMonth,
      budgetSetupDate: req.user.budgetSetupDate,
      user: req.user,
    });
  } catch (error) {
    next(error);
  }
}

export const updateAllowance = updateBudgetSetup;
