import express from 'express';
import {
  getAnalyticsSummary,
  getBudgetSummary,
} from '../controllers/analyticsController.js';
import { protect } from '../middleware/authMiddleware.js';

const router = express.Router();

router.use(protect);

router.get('/', getAnalyticsSummary);
router.get('/summary', getAnalyticsSummary);
router.get('/budget', getBudgetSummary);

export default router;

