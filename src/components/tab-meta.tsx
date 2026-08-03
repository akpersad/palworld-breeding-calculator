import type { TabId } from "@/lib/settings-shared";

/** Label + nav icon (24×24 stroke paths) for every selectable tab, shared by
 * the bottom nav and the Settings reorder list. */
export const TAB_META: Record<TabId | "settings", { label: string; icon: React.ReactNode }> = {
  breed: {
    label: "Breed",
    icon: (
      // egg
      <path d="M12 3.5c3.5 0 6.5 5 6.5 9.5a6.5 6.5 0 1 1-13 0C5.5 8.5 8.5 3.5 12 3.5Z" />
    ),
  },
  find: {
    label: "Find",
    icon: (
      // magnifier
      <>
        <circle cx="11" cy="11" r="6.5" />
        <path d="m20 20-3.8-3.8" />
      </>
    ),
  },
  plan: {
    label: "Plan",
    icon: (
      // route
      <>
        <circle cx="6" cy="5.5" r="2" />
        <circle cx="18" cy="18.5" r="2" />
        <path d="M8 5.5h6a4 4 0 0 1 0 8H10a4 4 0 0 0 0 8h6" transform="scale(1 0.92) translate(0 1)" />
      </>
    ),
  },
  traits: {
    label: "Traits",
    icon: (
      // sparkles
      <>
        <path d="M11 4.5l1.5 3.8 3.8 1.5-3.8 1.5L11 15.1l-1.5-3.8-3.8-1.5 3.8-1.5L11 4.5Z" />
        <path d="M17.75 14.5l.85 2.15 2.15.85-2.15.85-.85 2.15-.85-2.15-2.15-.85 2.15-.85.85-2.15Z" />
      </>
    ),
  },
  box: {
    label: "Box",
    icon: (
      // box / archive
      <>
        <rect x="4" y="4" width="16" height="5" rx="1.5" />
        <path d="M5.5 9v8.5A2.5 2.5 0 0 0 8 20h8a2.5 2.5 0 0 0 2.5-2.5V9" />
        <path d="M10 13h4" />
      </>
    ),
  },
  pals: {
    label: "Pals",
    icon: (
      // directory grid
      <>
        <rect x="4" y="4" width="7" height="7" rx="1.5" />
        <rect x="13" y="4" width="7" height="7" rx="1.5" />
        <rect x="4" y="13" width="7" height="7" rx="1.5" />
        <rect x="13" y="13" width="7" height="7" rx="1.5" />
      </>
    ),
  },
  items: {
    label: "Items",
    icon: (
      // hammer / crafting
      <>
        <path d="M14.5 4 20 9.5l-2.5 2.5L12 6.5 14.5 4Z" />
        <path d="M12.75 8.75 4.5 17a1.77 1.77 0 0 0 2.5 2.5l8.25-8.25" />
      </>
    ),
  },
  settings: {
    label: "Settings",
    icon: (
      // gear (lucide "settings"; the previous hand-tuned path self-intersected)
      <>
        <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
        <circle cx="12" cy="12" r="3" />
      </>
    ),
  },
};
