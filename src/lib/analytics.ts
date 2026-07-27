"use client";

import posthog from "posthog-js";

/**
 * Thin wrappers around PostHog. No-ops unless NEXT_PUBLIC_POSTHOG_KEY is set
 * at build time (init happens in src/instrumentation-client.ts), so the app
 * runs unchanged without a key. posthog-js swallows its own network failures,
 * so these can never break the app. Clicks and taps are autocaptured; track()
 * is only for actions whose meaning a raw click doesn't carry.
 */
const enabled = Boolean(process.env.NEXT_PUBLIC_POSTHOG_KEY);

/** Tie events to the signed-in account, so usage reads by name. */
export function identify(username: string) {
  if (enabled) posthog.identify(username);
}

/** Record an app action, e.g. track("tab_viewed", { tab: "plan" }). */
export function track(event: string, props?: Record<string, string | number | boolean>) {
  if (enabled) posthog.capture(event, props);
}
