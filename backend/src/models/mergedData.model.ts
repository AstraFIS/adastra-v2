import { Schema, model } from 'mongoose';

/**
 * merged_data: facebook_ad_reports + facebook_conversions already blended (see
 * mergedData.service). Rows keep every field of the blend, so the schema is open; the
 * model is only used to run aggregations.
 */
const mergedDataSchema = new Schema({}, { collection: 'merged_data', strict: false, versionKey: false, autoIndex: false });

export const MergedData = model('MergedData', mergedDataSchema);
