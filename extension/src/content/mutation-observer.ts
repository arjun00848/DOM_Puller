import { DEFAULT_DEBOUNCE_MS } from "@bridge/shared";

/**
 * Tracks DOM mutations (including SPA renders and infinite scroll) and bumps a
 * monotonically increasing page version after a debounce window. The version is
 * used as a cache key so stale snapshots are never served after a change.
 */
export class PageMutationTracker {
  private observer: MutationObserver | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private version = 0;

  constructor(
    private readonly onChange: () => void,
    private readonly debounceMs: number = DEFAULT_DEBOUNCE_MS,
  ) {}

  get currentVersion(): number {
    return this.version;
  }

  start(target: Node = document.documentElement): void {
    if (this.observer) return;
    try {
      this.observer = new MutationObserver(() => this.schedule());
      this.observer.observe(target, {
        subtree: true,
        childList: true,
        characterData: true,
      });
    } catch {
      this.observer = null;
    }
  }

  stop(): void {
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  invalidateNow(): void {
    this.version += 1;
    this.onChange();
  }

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.version += 1;
      this.onChange();
    }, this.debounceMs);
  }
}
