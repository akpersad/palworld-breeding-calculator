"use client";

import { useEffect } from "react";

export function SWRegister({ enabled }: { enabled: boolean }) {
  useEffect(() => {
    if (!enabled || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js").catch(() => {
      // offline support is progressive enhancement; the app works without it
    });
  }, [enabled]);
  return null;
}
