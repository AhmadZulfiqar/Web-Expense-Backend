import express from 'express';
import {
  createAccount,
  deleteAccount,
  depositToAccount,
  getAccounts,
  getAccountTransactions,
  transferBetweenAccounts,
  withdrawFromAccount,
} from '../controllers/accountController.js';
import { protect } from '../middleware/authMiddleware.js';

const router = express.Router();

router.use(protect);

router.get('/', getAccounts);
router.get('/transactions', getAccountTransactions);
router.post('/', createAccount);
router.post('/transfer', transferBetweenAccounts);
router.post('/:id/deposit', depositToAccount);
router.post('/:id/withdraw', withdrawFromAccount);
router.delete('/:id', deleteAccount);

export default router;

