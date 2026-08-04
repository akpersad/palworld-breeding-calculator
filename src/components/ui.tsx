"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { PALS, type Gender, type Pal } from "@/lib/data";
import { toggleOwned } from "@/lib/box";

/** Navigates to the pal's info page. Wrap an icon + name to make it tappable. */
export function PalLink({
  pal,
  className = "",
  decorative = false,
  children,
}: {
  pal: Pal;
  className?: string;
  /** for a second link duplicating an adjacent text link: out of the a11y tree and tab order */
  decorative?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={`/pal/${pal.icon}`}
      className={`pressable ${className}`}
      {...(decorative ? { "aria-hidden": true, tabIndex: -1 } : {})}
    >
      {children}
    </Link>
  );
}

export function PalIcon({
  pal,
  size = 40,
  className = "",
}: {
  pal: Pal;
  size?: number;
  className?: string;
}) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- local static PNGs, no optimizer needed
    <img
      src={`/pals/${pal.icon}.png`}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      className={`rounded-full bg-surface-2 border border-line shrink-0 ${className}`}
    />
  );
}

export function GenderMark({ gender, dim = false }: { gender: Gender; dim?: boolean }) {
  const male = gender === "MALE";
  return (
    <span
      aria-label={male ? "male" : "female"}
      className={`inline-flex items-center justify-center w-5 h-5 rounded-full text-[13px] font-semibold leading-none ${
        dim
          ? "bg-transparent text-ink-muted"
          : male
            ? "bg-male-soft text-male"
            : "bg-female-soft text-female"
      }`}
    >
      {male ? "♂" : "♀"}
    </span>
  );
}

/** ♂/♀ box-ownership toggle, used by the Box tab and the pal info pages. */
export function GenderToggle({ pal, gender, on }: { pal: Pal; gender: Gender; on: boolean }) {
  const male = gender === "MALE";
  return (
    <button
      aria-pressed={on}
      aria-label={`${male ? "Male" : "Female"} ${pal.name}`}
      onClick={() => toggleOwned(pal.internal, gender)}
      className={`pressable w-11 h-11 rounded-full text-[17px] font-semibold border ${
        on
          ? male
            ? "bg-male-soft text-male border-male"
            : "bg-female-soft text-female border-female"
          : "bg-transparent text-ink-muted border-line"
      }`}
    >
      {male ? "♂" : "♀"}
    </button>
  );
}

export function PalName({ pal, muted = false }: { pal: Pal; muted?: boolean }) {
  return (
    <span className="min-w-0 flex items-baseline gap-1.5">
      <span className={`truncate font-medium ${muted ? "text-ink-muted" : ""}`}>{pal.name}</span>
      <span className="tnum text-xs text-ink-muted shrink-0">#{pal.label}</span>
    </span>
  );
}

/** Search field with a clear (X) button; hides the native webkit clear so there's one X. */
export function SearchInput({
  value,
  onChange,
  autoFocus = false,
  className = "",
  fieldClassName = "bg-surface",
  placeholder = "Search pals",
}: {
  value: string;
  onChange: (value: string) => void;
  autoFocus?: boolean;
  className?: string;
  fieldClassName?: string;
  placeholder?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className={`relative ${className}`}>
      <input
        ref={ref}
        type="search"
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className={`w-full h-11 pl-3 pr-10 rounded-(--radius-row) border border-line placeholder:text-ink-muted [&::-webkit-search-cancel-button]:hidden ${fieldClassName}`}
      />
      {value && (
        <button
          onClick={() => {
            onChange("");
            ref.current?.focus();
          }}
          aria-label="Clear search"
          className="pressable absolute inset-y-0 right-0 w-11 flex items-center justify-center text-ink-muted"
        >
          <svg
            viewBox="0 0 24 24"
            className="w-4 h-4"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
          >
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      )}
    </div>
  );
}

/** Row-style button that opens the picker: shows the chosen pal or a prompt. */
export function PickerButton({
  pal,
  placeholder,
  onClick,
}: {
  pal: Pal | null;
  placeholder: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="pressable w-full flex items-center gap-3 p-3 min-h-[64px] rounded-(--radius-row) bg-surface border border-line text-left"
    >
      {pal ? (
        <>
          <PalIcon pal={pal} size={40} />
          <PalName pal={pal} />
        </>
      ) : (
        <>
          <span className="w-10 h-10 rounded-full border border-dashed border-line bg-bg shrink-0" />
          <span className="text-ink-muted">{placeholder}</span>
        </>
      )}
      <svg
        viewBox="0 0 24 24"
        className="w-4 h-4 ml-auto text-ink-muted shrink-0"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="m8 9 4-4 4 4" />
        <path d="m8 15 4 4 4-4" />
      </svg>
    </button>
  );
}

/**
 * Full-height bottom-sheet pal picker with search. Native <dialog> for focus
 * trap, Esc, and backdrop dismissal for free.
 */
export function PalPicker({
  open,
  title,
  onClose,
  onPick,
  hideDuplicates = true,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  onPick: (pal: Pal) => void;
  hideDuplicates?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setQuery("");
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const results = useMemo(() => {
    // nobreed pals are never valid parents or breeding targets, so they are
    // excluded from every picker regardless of the duplicates setting
    const pool = (hideDuplicates ? PALS.filter((p) => !p.dup) : PALS).filter((p) => !p.nobreed);
    const q = query.trim().toLowerCase();
    if (!q) return pool;
    const starts = pool.filter((p) => p.name.toLowerCase().startsWith(q));
    const contains = pool.filter(
      (p) => !p.name.toLowerCase().startsWith(q) && p.name.toLowerCase().includes(q)
    );
    return [...starts, ...contains];
  }, [query, hideDuplicates]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose(); // backdrop tap
      }}
      className="m-0 mt-auto mx-auto w-full max-w-md h-[85dvh] max-h-[85dvh] rounded-t-(--radius-sheet) bg-surface-2 text-ink shadow-(--shadow-float) backdrop:bg-transparent flex-col"
      style={{ display: open ? "flex" : "none" }}
    >
      <div className="p-4 pb-2 border-b border-line">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-xl font-semibold">{title}</h2>
          <button
            onClick={onClose}
            aria-label="Close"
            className="pressable w-11 h-11 -mr-2 flex items-center justify-center rounded-full text-ink-muted"
          >
            <svg
              viewBox="0 0 24 24"
              className="w-5 h-5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <SearchInput autoFocus value={query} onChange={setQuery} fieldClassName="bg-bg" />
      </div>
      <ul className="flex-1 overflow-y-auto overscroll-contain p-2">
        {results.length === 0 && (
          <li className="p-6 text-center text-ink-muted">
            No pal matches “{query}”. Check the spelling.
          </li>
        )}
        {results.map((p) => (
          <li key={p.internal}>
            <button
              onClick={() => {
                onPick(p);
                onClose();
              }}
              className="pressable w-full flex items-center gap-3 px-2 py-2 min-h-[56px] rounded-(--radius-row) text-left hover:bg-bg"
            >
              <PalIcon pal={p} size={40} />
              <PalName pal={p} />
            </button>
          </li>
        ))}
      </ul>
    </dialog>
  );
}

export function EmptyState({
  title,
  children,
  action,
}: {
  title: string;
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="rise-in text-center px-6 py-14">
      <h2 className="font-display text-2xl mb-2">{title}</h2>
      <p className="text-ink-muted text-balance mb-5">{children}</p>
      {action}
    </div>
  );
}
