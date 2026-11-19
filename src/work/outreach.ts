const minute = 60_000;

function delay(meanMinutes: number) {
  return meanMinutes * minute * (0.5 + (Math.random() + Math.random()) / 2);
}

/** One sampled deadline per opportunity. Work can postpone it without a new draw. */
export class OutreachTimer {
  private dueAt: number;
  private timer?: ReturnType<typeof setTimeout>;
  private busy = false;

  constructor(private now: () => number, private speak: () => void) {
    this.dueAt = now() + delay(30);
    this.arm(this.dueAt);
  }

  turnFinished() {
    this.dueAt = this.now() + delay(120);
    if (!this.busy) this.arm(this.dueAt);
  }

  setBusy(busy: boolean) {
    if (this.busy === busy) return;
    this.busy = busy;
    if (busy) clearTimeout(this.timer);
    else this.arm(Math.max(this.dueAt, this.now() + 10 * minute));
  }

  private arm(at: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(this.speak, Math.max(0, Math.ceil(at - this.now()))).unref();
  }

  close() { clearTimeout(this.timer); }
}
