import { Schema, model } from 'mongoose';

/** The two product lines the dashboard filters on ("ED + GLP"). */
export const AD_CATEGORIES = ['ED', 'GLP'] as const;
export type AdCategory = (typeof AD_CATEGORIES)[number];

/** What a saved choice is for: a whole offer, or one ad (an ad's choice wins over its offer's). */
export const CATEGORY_KINDS = ['offer', 'ad'] as const;
export type CategoryKind = (typeof CATEGORY_KINDS)[number];

/** Which rows a choice is for: the Meta export (facebook_ad_reports) or partner data (facebook_conversions). */
export const CATEGORY_SOURCES = ['meta', 'partner'] as const;
export type CategorySource = (typeof CATEGORY_SOURCES)[number];

/**
 * ED / GLP chosen by hand on the Ad groups page, for rows the names alone don't place
 * (see categoryExpr in fbStatistics.service). One row per source + offer or ad in
 * `ad_categories`; no row means "Auto" (decided from the offer and ad names).
 */
export interface IAdCategory {
  source: CategorySource;
  kind: CategoryKind;
  name: string;
  category: AdCategory;
}

const adCategorySchema = new Schema<IAdCategory>(
  {
    source: { type: String, required: true, enum: CATEGORY_SOURCES },
    kind: { type: String, required: true, enum: CATEGORY_KINDS },
    name: { type: String, required: true, trim: true, maxlength: 300 },
    category: { type: String, required: true, enum: AD_CATEGORIES },
  },
  { collection: 'ad_categories', versionKey: false, timestamps: true },
);

adCategorySchema.index({ source: 1, kind: 1, name: 1 }, { unique: true, name: 'source_kind_name' });

export const AdCategoryChoice = model<IAdCategory>('AdCategoryChoice', adCategorySchema);
