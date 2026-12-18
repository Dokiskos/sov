/** Who is talking: a level from 0 to 1 goes "on" above `on` and back "off" only after it has
 * stayed under `off` for `holdMs`, so short pauses between words don't make the ring flicker. */
export class VoiceActivity {
  private talking = false;
  private quietSince: number | null = null;
  constructor(
    private on = 0.04,
    private off = 0.02,
    private holdMs = 450,
  ) {}

  /** Feeds one level reading taken at `at` (ms); returns whether they are talking now. */
  update(level: number, at: number): boolean {
    if (level >= this.on) {
      this.talking = true;
      this.quietSince = null;
    } else if (this.talking && level < this.off) {
      this.quietSince ??= at;
      if (at - this.quietSince >= this.holdMs) this.talking = false;
    } else if (level >= this.off) {
      this.quietSince = null;
    }
    return this.talking;
  }

  get speaking() {
    return this.talking;
  }
}

/** Root mean square of time-domain samples centred on 128 (an AnalyserNode's byte data), 0 to 1. */
export function rmsLevel(samples: Uint8Array): number {
  if (!samples.length) return 0;
  let sum = 0;
  for (const s of samples) {
    const v = (s - 128) / 128;
    sum += v * v;
  }
  return Math.sqrt(sum / samples.length);
}
