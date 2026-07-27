import posthog from "posthog-js";

/**
 * PostHog boot (Next runs this file once, client-side, before the app is
 * interactive). Only arms itself when a key is configured; without one the
 * app behaves exactly as before. Wrappers for app code live in
 * src/lib/analytics.ts.
 */
const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
if (key) {
  posthog.init(key, {
    // proxied through our own domain (next.config.ts rewrites) so content
    // blockers don't eat the requests
    api_host: "/ingest",
    ui_host: "https://us.posthog.com",
    // person profiles only for signed-in users; identify() runs in AppShell
    person_profiles: "identified_only",
  });
  // same convenience the official snippet provides: inspectable from devtools
  (window as unknown as { posthog: typeof posthog }).posthog = posthog;
}
