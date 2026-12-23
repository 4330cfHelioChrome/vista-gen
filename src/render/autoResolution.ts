/** Render scales, from full to half of the chosen resolution. */
export const SCALES = [1, 0.85, 0.72, 0.6, 0.5];
/** Frame time (ms) above which the picture gets coarser: below about 48 frames per second. */
const SLOW = 21;
/** Frame time (ms) that counts as smooth: at a 60 Hz display every frame takes 16.7. */
const SMOOTH = 17.8;
const WINDOW = 1000;

/**
 * Adaptive resolution: lowers the number of pixels drawn while the frame rate is too low and
 * raises it again when there is room. Works on the median frame time of one-second windows, so
 * single hitches (a tile upload, garbage collection) don't count.
 */
export class AutoResolution {
  on = true;
  private level = 0;
  private times: number[] = [];
  private sum = 0;
  private smooth = 0;
  /** Smooth windows needed before trying a finer picture; doubles whenever that attempt fails. */
  private patience = 4;
  private raised = false;
  /** Median before the last lowering, to notice when pixels are not what costs the time. */
  private before = 0;
  /** Windows to wait, after lowering did not help, before lowering again. */
  private rest = 0;

  get scale(): number { return this.on ? SCALES[this.level] : 1; }

  /** Forget the past, e.g. after a change of quality or window size. */
  reset(): void {
    this.level = this.smooth = this.before = this.rest = this.sum = 0;
    this.times.length = 0; this.patience = 4; this.raised = false;
  }

  /** Report one frame's duration (ms). True when `scale` has changed. */
  frame(ms: number): boolean {
    if (!this.on || ms > 400) return false; // hidden tab, or a one-off stall
    this.times.push(ms); this.sum += ms;
    if (this.sum < WINDOW || this.times.length < 8) return false;
    const m = this.times.sort((a, b) => a - b)[this.times.length >> 1];
    this.times.length = 0; this.sum = 0;
    return this.judge(m);
  }

  private judge(median: number): boolean {
    const raised = this.raised, before = this.before;
    this.raised = false; this.before = 0;
    if (before && median > before * 0.95) {
      // A third fewer pixels, same speed: the time goes elsewhere, so give the sharpness back.
      this.level--; this.rest = 20;
      return true;
    }
    if (this.rest > 0) this.rest--;
    if (median > SLOW) {
      this.smooth = 0;
      if (raised) this.patience = Math.min(64, this.patience * 2);
      if (this.level === SCALES.length - 1 || this.rest) return false;
      this.level++; this.before = median;
      return true;
    }
    if (median > SMOOTH) { this.smooth = 0; return false; }
    if (this.level === 0 || ++this.smooth < this.patience) return false;
    this.level--; this.smooth = 0; this.raised = true;
    return true;
  }
}
