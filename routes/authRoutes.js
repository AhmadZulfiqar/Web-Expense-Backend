import express from 'express';
import {
  getMe,
  login,
  register,
  updateAllowance,
  updateBudgetSetup,
} from '../controllers/authController.js';
import { protect } from '../middleware/authMiddleware.js';

const router = express.Router();

router.post('/register', register);
router.post('/login', login);
router.get('/me', protect, getMe);
router.patch('/allowance', protect, updateAllowance);
router.patch('/budget-setup', protect, updateBudgetSetup);

export default router;

