import type { NextFunction, Request, Response } from 'express';
import { HttpError } from '../utils/httpError.js';

/**
 * Keys whose numbers are money built on ad spend: spend itself, provider fees, profit, ROAS
 * and the cost-per metrics (CPM, CPC, CPL, CPA, CAC). Revenue, counts and rates (CTR, CR)
 * are not matched and stay visible.
 */
const MONEY_KEY =
  /spend|spent|profit|roas|cost|margin|break_?even|withfee|(^|_)(fee|fees|cpm|cpc|cpl|cpa|cac)(_|$)|fee(rate|pct|s?usd)/i;
/** camelCase cost-per keys such as cpcUsd (case-sensitive, so "cached" is not caught). */
const MONEY_CAMEL = /^(cpm|cpc|cpl|cpa|cac)[A-Z]|[a-z](Cpm|Cpc|Cpl|Cpa|Cac|Fee)([A-Z]|$)/;

export function isMoneyKey(key: string): boolean {
  return MONEY_KEY.test(key) || MONEY_CAMEL.test(key);
}

/**
 * Replaces every number under a money key with null, including numbers nested inside it
 * (spend: { total: 5 } → { total: null }). Arrays and objects keep their shape.
 */
export function stripMoney(value: unknown, underMoneyKey = false): unknown {
  if (Array.isArray(value)) return value.map((v) => stripMoney(v, underMoneyKey));
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = stripMoney(v, underMoneyKey || isMoneyKey(k));
    return out;
  }
  if (underMoneyKey && typeof value === 'number') return null;
  return value;
}

/** An insights answer built in revenue mode (fbInsights.service): no spend in it anywhere. */
function isRevenueMode(v: unknown): boolean {
  return v !== null && typeof v === 'object' && !Array.isArray(v) && 'revenue_mode' in v;
}

/**
 * Use after requireAuth. For users whose access has hide_financials, every JSON answer has its
 * money numbers removed before it leaves the server, so they cannot be read from the browser
 * either. It wraps res.send, so cached answers (sent as text) are covered too.
 */
export function hideFinancials(req: Request, res: Response, next: NextFunction): void {
  if (!req.user?.access.hide_financials) return next();
  const send = res.send.bind(res);
  res.send = ((body?: unknown) => {
    if (typeof body === 'string' && res.statusCode === 200) {
      try {
        const parsed = JSON.parse(body) as unknown;
        // revenue-mode insights hold no spend at all (cost = expected revenue): send as built
        if (isRevenueMode(parsed)) return send(body);
        return send(JSON.stringify(stripMoney(parsed)));
      } catch {
        // not JSON: send as it is
      }
    } else if (body !== null && typeof body === 'object' && !Buffer.isBuffer(body)) {
      return send(isRevenueMode(body) ? body : stripMoney(body));
    }
    return send(body);
  }) as Response['send'];
  next();
}

/** Use after requireAuth. Closes a route (such as Finance) to users who may not see money. */
export function denyIfFinancialsHidden(req: Request, _res: Response, next: NextFunction): void {
  if (req.user?.access.hide_financials) return next(new HttpError(403, 'Spend and profit are hidden for your account'));
  next();
}
