// Decoded directory table for the Pals tab. Import only from the lazily
// loaded PalsScreen chunk: this pulls the 14KB dex.json into whichever
// bundle imports it.
import raw from "@/data/dex.json";

/** work suitability short names, canonical in-game order (matches WorkCard) */
export const WORK_ORDER = raw.work as string[];

/** element type names, canonical in-game order */
export const ELEMENT_ORDER = raw.elements as string[];

export interface DexEntry {
  hp: number;
  atk: number;
  def: number;
  stamina: number;
  food: number;
  run: number;
  /** mounted sprint speed; 0 = not rideable */
  ride: number;
  /** suitability level per work type, WORK_ORDER order */
  work: number[];
  /** element names, ELEMENT_ORDER order */
  elements: string[];
}

type Packed = [number, number, number, number, number, number, number, string, number];

/** aligned with PALS (same index) */
export const DEX: DexEntry[] = (raw.pals as Packed[]).map(
  ([hp, atk, def, stamina, food, run, ride, work, mask]) => ({
    hp,
    atk,
    def,
    stamina,
    food,
    run,
    ride,
    work: [...work].map(Number),
    elements: ELEMENT_ORDER.filter((_, i) => mask & (1 << i)),
  })
);
