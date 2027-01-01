import { inject } from '@vercel/analytics';
import { injectSpeedInsights } from '@vercel/speed-insights';

export const startAnalytics = () => {
  inject();
  injectSpeedInsights();
};
