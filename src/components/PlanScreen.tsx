"use client";

import { useMemo, useState } from "react";
import { PALS, parentsOf, type Pal } from "@/lib/data";
import { ownedCount, toOwnedMap, useBox } from "@/lib/box";
import { planFor } from "@/lib/planner";
import { EmptyState, GenderMark, PalIcon, PalName, PickerButton, PalPicker } from "./ui";

export function PlanScreen({ goToBox }: { goToBox: () => void }) {
  const [target, setTarget] = useState<Pal | null>(null);
  const [picking, setPicking] = useState(false);
  const box = useBox();
  const owned = useMemo(() => toOwnedMap(box), [box]);
  const plan = useMemo(
    () => (target ? planFor(target.idx, owned) : null),
    [target, owned]
  );

  const boxEmpty = ownedCount(box) === 0;
  const selfOnly = target
    ? parentsOf(target.idx).every((p) => p.a === target.idx && p.b === target.idx)
    : false;

  return (
    <div className="flex flex-col gap-3">
      <PickerButton
        pal={target}
        placeholder="Which pal do you want?"
        onClick={() => setPicking(true)}
      />

      {!target && !boxEmpty && (
        <EmptyState title="Chart the chain">
          Pick a target. Hatchery plans the shortest breeding chain using only the pals and genders
          in your box.
        </EmptyState>
      )}

      {boxEmpty && (
        <EmptyState
          title="Your box is empty"
          action={
            <button
              onClick={goToBox}
              className="pressable h-11 px-5 rounded-full bg-accent text-white font-medium"
            >
              Add your pals
            </button>
          }
        >
          Add the pals you own, with their genders, and Hatchery plans around them.
        </EmptyState>
      )}

      {target && !boxEmpty && plan && plan.steps.length === 0 && (
        <div className="rise-in rounded-(--radius-card) bg-surface border border-line p-4">
          <p>
            <span className="font-medium">{target.name}</span> is already in your box. Nothing to
            breed.
          </p>
        </div>
      )}

      {target && !boxEmpty && !plan && (
        <div className="rise-in rounded-(--radius-card) bg-surface border border-line p-4">
          {selfOnly ? (
            <p>
              <span className="font-medium">{target.name}</span> only breeds with another{" "}
              {target.name}, so no chain can reach it. Catch one first.
            </p>
          ) : (
            <p>
              No chain reaches <span className="font-medium">{target.name}</span> from your current
              box. Add more pals to your box, or check the Find tab for the pairs it needs.
            </p>
          )}
        </div>
      )}

      {target && plan && plan.steps.length > 0 && (
        <div className="rise-in flex flex-col gap-2">
          <h2 className="px-1 text-sm font-semibold text-ink-muted">
            {plan.steps.length} {plan.steps.length === 1 ? "step" : "steps"}
          </h2>
          <ol className="flex flex-col gap-2">
            {plan.steps.map((step, i) => {
              const father = PALS[step.father];
              const mother = PALS[step.mother];
              const child = PALS[step.child];
              return (
                <li
                  key={step.child}
                  className="rounded-(--radius-card) bg-surface border border-line p-3"
                >
                  <p className="tnum text-xs font-semibold text-ink-muted mb-2">step {i + 1}</p>
                  <div className="flex items-center gap-2 min-w-0">
                    <Parent pal={father} gender="MALE" fromBox={step.fatherOwned} />
                    <span className="text-ink-muted shrink-0">×</span>
                    <Parent pal={mother} gender="FEMALE" fromBox={step.motherOwned} />
                  </div>
                  <div className="flex items-center gap-2 mt-2 pt-2 border-t border-line">
                    <svg
                      viewBox="0 0 24 24"
                      className="w-4 h-4 text-accent shrink-0 ml-1"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.75"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M12 5v14m0 0-5-5m5 5 5-5" />
                    </svg>
                    <PalIcon pal={child} size={36} />
                    <PalName pal={child} />
                    {step.child === plan.target && (
                      <span className="ml-auto shrink-0 text-xs font-semibold text-accent bg-accent-soft rounded-full px-2.5 py-1">
                        target
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
          <p className="px-1 text-xs text-ink-muted">
            Bred pals hatch as either gender, so re-hatch an egg if a step needs the other one.
          </p>
        </div>
      )}

      <PalPicker
        open={picking}
        title="Target pal"
        onClose={() => setPicking(false)}
        onPick={setTarget}
      />
    </div>
  );
}

function Parent({
  pal,
  gender,
  fromBox,
}: {
  pal: Pal;
  gender: "MALE" | "FEMALE";
  fromBox: boolean;
}) {
  return (
    <span className="flex items-center gap-1.5 min-w-0 flex-1">
      <PalIcon pal={pal} size={36} />
      <span className="min-w-0 flex flex-col">
        <span className="flex items-center gap-1 min-w-0">
          <span className="truncate font-medium text-sm">{pal.name}</span>
          <GenderMark gender={gender} />
        </span>
        <span className="text-xs text-ink-muted">{fromBox ? "from your box" : "bred above"}</span>
      </span>
    </span>
  );
}
