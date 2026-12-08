// Region redirects (from Region pages/code/redirects.js). All permanent (301) except the /us and /canada hubs.
// (or merge into an existing redirects() list). All are permanent (301).
// Fixes the 6 broken Canada homepage links today, and keeps old addresses working.

export const CA = ["ontario","british-columbia","alberta","federal","saskatchewan","manitoba",
  "nova-scotia","new-brunswick","prince-edward-island","newfoundland-and-labrador"];
export const US = ["arizona","california","delaware","florida","illinois","iowa","maine","maryland",
  "massachusetts","michigan","minnesota","new-hampshire","new-jersey","new-york","north-carolina",
  "ohio","pennsylvania","tennessee","texas","vermont","washington","wisconsin"];

export const regionRedirects = [
  // Canada: old "severance-pay-<province>" style → /canada/<province>
  ...CA.map((p) => ({ source: `/canada/severance-pay-${p}`, destination: `/canada/${p}`, permanent: true })),
  ...CA.map((p) => ({ source: `/severance-pay-${p}`, destination: `/canada/${p}`, permanent: true })),
  // US: old preview / prototype addresses → /us/<state>
  ...US.map((s) => ({ source: `/severance-pay-${s}`, destination: `/us/${s}`, permanent: true })),
  ...US.map((s) => ({ source: `/us/severance-pay-${s}`, destination: `/us/${s}`, permanent: true })),
  { source: "/severance-california", destination: "/us/california", permanent: true },
  { source: "/severance-new-jersey", destination: "/us/new-jersey", permanent: true },
  { source: "/severance-new-york", destination: "/us/new-york", permanent: true },
  { source: "/severance-illinois", destination: "/us/illinois", permanent: true },
  // US tables: old file names → new addresses
  { source: "/severance-rules-by-state", destination: "/us/severance-rules-by-state", permanent: true },
  { source: "/states-with-layoff-notice-laws", destination: "/us/layoff-notice-laws", permanent: true },
  { source: "/states-that-pay-out-unused-vacation", destination: "/us/vacation-payout", permanent: true },
  { source: "/states-where-severance-delays-unemployment", destination: "/us/severance-and-unemployment", permanent: true },
  // Hubs: friendly short addresses
  { source: "/us", destination: "/us/federal", permanent: false },
  { source: "/canada", destination: "/canada/provinces", permanent: false },
];

