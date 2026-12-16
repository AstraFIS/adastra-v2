import { BING_MEDIA_BUYERS, FACEBOOK_ACCESS_GROUPS, type AuthUser, type UserAccess } from '@/types/auth';
import type { PlatformId } from '@/types/platforms';

export const FULL_ACCESS: UserAccess = {
  facebook: [...FACEBOOK_ACCESS_GROUPS],
  google: true,
  microsoft: true,
  bing_buyers: [...BING_MEDIA_BUYERS],
  hide_financials: false,
  overview: true,
};

/** The access that actually applies: admins see everything regardless of their stored list. Mirrors the backend. */
export function effectiveAccess(user: Pick<AuthUser, 'role' | 'access'>): UserAccess {
  // an older backend may not send bing_buyers yet
  return user.role === 'admin'
    ? FULL_ACCESS
    : {
        ...user.access,
        bing_buyers: user.access.bing_buyers ?? [],
        hide_financials: user.access.hide_financials ?? false,
        overview: user.access.overview ?? true,
      };
}

/** True when the user may open the All Platforms Overview (front page). */
export function canSeeOverview(user: Pick<AuthUser, 'role' | 'access'> | null): boolean {
  return !!user && effectiveAccess(user).overview !== false;
}

/** Where "/" sends a user without the overview: their first platform, or null when they have none. */
export function homePath(user: Pick<AuthUser, 'role' | 'access'> | null): string | null {
  if (canSeeOverview(user)) return '/';
  if (canSeePlatform(user, 'facebook')) return '/platforms/facebook';
  if (canSeePlatform(user, 'microsoft')) return '/platforms/microsoft';
  return null;
}

/** True when money (revenue, spend, profit) is hidden for this user (never for admins). Mirrors the backend. */
export function hidesFinancials(user: Pick<AuthUser, 'role' | 'access'> | null): boolean {
  return !!user && effectiveAccess(user).hide_financials === true;
}

export function canSeePlatform(user: Pick<AuthUser, 'role' | 'access'> | null, platform: PlatformId): boolean {
  if (!user) return false;
  const access = effectiveAccess(user);
  return platform === 'facebook' ? access.facebook.length > 0 : access[platform];
}

const MONEY_KEY =
  /spend|spent|profit|roas|cost|margin|break_?even|withfee|revenue|payout|amount|(^|_)(fee|fees|cpm|cpc|cpl|cpa|cac|rev|rpm|aov|epc)(_|$)|fee(rate|pct|s?usd)/i;
const MONEY_CAMEL = /^(cpm|cpc|cpl|cpa|cac|rev)[A-Z]|[a-z](Cpm|Cpc|Cpl|Cpa|Cac|Fee|Rev)([A-Z]|$)/;

/** True for keys the backend blanks for hide_financials users (mirrors backend/src/middleware/hideFinancials.ts). */
export function isMoneyKey(key: string): boolean {
  return MONEY_KEY.test(key) || MONEY_CAMEL.test(key);
}
