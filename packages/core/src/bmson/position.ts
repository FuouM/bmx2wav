import { BAR_MAX_COUNT } from "../constants.ts";
import { gcd, lcm } from "../format.ts";
import type { Bar } from "../base/bar.ts";
import type { BmsData } from "../base/bms-data.ts";
import { BmsonError } from "./errors.ts";
import type { BmsonData } from "./parser.ts";

interface BarInformation {
  barNumber: number;
  start: number;
  length: number;
}

/** Maps BMSON pulse positions to BMS bars and slots, growing bar resolutions as needed. */
export class PositionConverter {
  private readonly bms: BmsData;
  private readonly table: BarInformation[] = [];
  private maxUseBarNumber = -1;

  constructor(bms: BmsData, bmson: BmsonData) {
    this.bms = bms;
    if (bmson.lines.length === 0) this.initializeAsDefault(bmson.info.resolution);
    else this.initializeByLines(bmson.lines.map((l) => l.position), bmson.info.resolution);
  }

  private initializeAsDefault(resolution: number): void {
    for (let i = 0; i <= BAR_MAX_COUNT; i += 1) {
      this.table.push({ barNumber: i, start: resolution * 4 * i, length: resolution * 4 });
    }
    this.maxUseBarNumber = BAR_MAX_COUNT - 1;
  }

  private initializeByLines(positions: number[], resolution: number): void {
    // Sorted, and duplicate bar lines dropped (a zero-length bar cannot hold anything).
    const lines = [...new Set(positions)].sort((a, b) => a - b);
    let i = 0;
    if (lines[0] !== 0) {
      this.table[0] = { barNumber: 0, start: 0, length: 0 };
      i = 1;
    }
    for (const position of lines) {
      if (i > BAR_MAX_COUNT) throw BmsonError.barOutOfRange();
      this.table[i] = { barNumber: i, start: position, length: 0 };
      this.maxUseBarNumber = i - 1;
      if (i > 0) {
        const prev = this.table[i - 1]!;
        prev.length = position - prev.start;
        if (prev.length !== resolution * 4) this.bms.bars[i - 1]!.ratio = prev.length / (resolution * 4);
      }
      i += 1;
    }
  }

  private barInfo(position: number): BarInformation {
    for (let i = 1; i < this.table.length; i += 1) {
      if (position < this.table[i]!.start) return this.table[i - 1]!;
      if (i > this.maxUseBarNumber) throw BmsonError.outOfLineRange();
    }
    throw BmsonError.barOutOfRange();
  }

  /**
   * Finds the bar and slot of `position` and calls `f`. The bar's resolution grows so the slot is exact.
   * (The original grew it to lcm(resolution, gcd(length, offset)), which put off-grid notes early;
   * this uses length / gcd(length, offset), the smallest resolution that holds the offset exactly.)
   */
  at(position: number, f: (bar: Bar, positionOfBar: number) => void): void {
    const info = this.barInfo(position);
    const bar = this.bms.bars[info.barNumber]!;
    const offset = position - info.start;
    const needed = info.length / gcd(info.length, offset);
    const resolution = lcm(bar.resolution, needed);
    bar.multiplyResolution(resolution / bar.resolution);
    f(bar, Math.round((offset * resolution) / info.length));
  }
}
