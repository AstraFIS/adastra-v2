import { Router } from 'express';
import {
  classifyAds,
  getAdAccess,
  getCategories,
  getMergedData,
  getAiStatus,
  getPartnerOffers,
  getUnnamedRows,
  postMergedRebuild,
  putCategories,
  putPartnerOffers,
  saveAdAccess,
  saveUnnamedRows,
} from '../controllers/adAccess.controller.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

export const adAccessRouter = Router();

// admin only: this decides which ads every other user can see
adAccessRouter.use(requireAuth, requireRole('admin'));

adAccessRouter.get('/', getAdAccess);
adAccessRouter.put('/', saveAdAccess);
adAccessRouter.get('/rows', getUnnamedRows);
adAccessRouter.put('/rows', saveUnnamedRows);
adAccessRouter.get('/partners', getPartnerOffers);
adAccessRouter.put('/partners', putPartnerOffers);
adAccessRouter.get('/merged-data', getMergedData);
adAccessRouter.post('/merged-data/rebuild', postMergedRebuild);
adAccessRouter.get('/categories', getCategories);
adAccessRouter.put('/categories', putCategories);
adAccessRouter.get('/ai-status', getAiStatus);
adAccessRouter.post('/classify', classifyAds);
