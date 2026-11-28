import express from 'express';
import {
  createLoan,
  deleteLoan,
  getLoans,
  repayLoan,
} from '../controllers/loanController.js';
import { protect } from '../middleware/authMiddleware.js';

const router = express.Router();

router.use(protect);

router.get('/', getLoans);
router.post('/', createLoan);
router.post('/:id/repay', repayLoan);
router.delete('/:id', deleteLoan);

export default router;
