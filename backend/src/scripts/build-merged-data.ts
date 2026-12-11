/**
 * Builds (or rebuilds) the merged_data collection: facebook_ad_reports + facebook_conversions
 * + provider fees blended once, as the dashboards see them. Safe to run any time: the
 * collection is replaced in one step and the source collections are only read.
 *
 *   npm run merged:build -w backend
 */
import 'dotenv/config';
import { connectDb, disconnectDb } from '../config/db.js';
import { mergedDataStages } from '../services/fbStatistics.service.js';
import { rebuildMergedData } from '../services/mergedData.service.js';

await connectDb();
try {
  const status = await rebuildMergedData(mergedDataStages());
  console.log(`merged_data ready: ${status.rows} rows, built in ${status.build_ms} ms`);
} finally {
  await disconnectDb();
}
