import type { NextFunction, Request, Response } from 'express';
import { HttpError } from '../utils/httpError.js';

/**
 * Keys whose numbers are money: revenue, spend, provider fees, profit, ROAS and the cost-per
 * metrics (CPM, CPC, CPL, CPA, CAC). Counts (impressions, clicks, purchases…) and rates
 * (CTR, CR) are not matched and stay visible.
 */
const MONEY_KEY =
  /spend|spent|profit|roas|cost|margin|break_?even|withfee|revenue|payout|amount|(^|_)(fee|fees|cpm|cpc|cpl|cpa|cac|rev|rpm|aov|epc)(_|$)|fee(rate|pct|s?usd)/i;
/** camelCase cost-per keys such as cpcUsd (case-sensitive, so "cached" is not caught). */
const MONEY_CAMEL = /^(cpm|cpc|cpl|cpa|cac|rev)[A-Z]|[a-z](Cpm|Cpc|Cpl|Cpa|Cac|Fee|Rev)([A-Z]|$)/;

export function isMoneyKey(key: string): boolean {
  return MONEY_KEY.test(key) || MONEY_CAMEL.test(key);
}

const DOLLARS = /\$\s?\d[\d,]*(\.\d+)?(\s?[kKmMbB]\b)?/g;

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
  // money written into text (recommendations, reasons): "$1,234.50", "−$45", "$2.9K" → "$—"
  if (typeof value === 'string') return value.replace(DOLLARS, '$—');
  return value;
}

/** An insights answer built in purchase mode (fbInsights.service): no money in it anywhere. */
function isPurchaseMode(v: unknown): boolean {
  return v !== null && typeof v === 'object' && !Array.isArray(v) && 'purchase_mode' in v;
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
        // purchase-mode insights hold no money at all (purchase counts in unit form): send as built
        if (isPurchaseMode(parsed)) return send(body);
        return send(JSON.stringify(stripMoney(parsed)));
      } catch {
        // not JSON: send as it is
      }
    } else if (body !== null && typeof body === 'object' && !Buffer.isBuffer(body)) {
      return send(isPurchaseMode(body) ? body : stripMoney(body));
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
