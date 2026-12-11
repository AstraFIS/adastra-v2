import { Router } from 'express';
import { dbState } from '../config/db.js';
import { env } from '../config/env.js';

export const healthRouter = Router();

healthRouter.get('/', (_req, res) => {
  const db = dbState();
  res.status(db === 'connected' ? 200 : 503).json({
    status: db === 'connected' ? 'ok' : 'degraded',
    db,
    // where the Facebook dashboards read from: "live" (blend per request) or "merged" (merged_data)
    data_source: env.dataSource,
    uptime: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});
