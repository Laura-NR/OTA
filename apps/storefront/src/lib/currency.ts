import { BASE_CURRENCY } from '@ota/domain';
import { publicCurrenciesSchema, type PublicCurrenciesDto } from '@ota/schemas';
import { cache } from 'react';

import { sharedRead } from './api';
import { EUR_ONLY, type DisplayMoney } from './display-money';

/**
 * The currencies on offer and today's rates, the same for every visitor, shown
 * in EUR until the browser picks the visitor's currency
 * (`docs/cacheable-pages-plan.md` P4a). The layout's starting point, kept 60 s
 * like every shared read; when the API cannot be reached the page offers EUR
 * only (the layout never fails a page, see `getSiteFeatures`).
 */
export const getSharedMoney = cache(async (): Promise<DisplayMoney> => {
  let rates: PublicCurrenciesDto | null;
  try {
    const parsed = publicCurrenciesSchema.safeParse(
      await sharedRead<unknown>('/catalog/currencies'),
    );
    rates = parsed.success ? parsed.data : null;
  } catch {
    rates = null;
  }
  if (!rates || rates.currencies.length === 0) {
    return { ...EUR_ONLY, lockAt: rates?.lockAt ?? EUR_ONLY.lockAt };
  }
  return {
    code: BASE_CURRENCY,
    rate: null,
    rateDate: rates.rateDate,
    options: [
      { code: BASE_CURRENCY, rate: null },
      ...rates.currencies.map((currency) => ({
        code: currency.code,
        rate: currency.rate,
      })),
    ],
    lockAt: rates.lockAt,
    signedIn: false,
  };
});
