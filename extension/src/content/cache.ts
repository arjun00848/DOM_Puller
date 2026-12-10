import { DEFAULT_CACHE_TTL_MS } from "@bridge/shared";

interface CacheEntry<T> {
  value: T;
  createdAt: number;
  version: number;
  key: string;
}

/**
 * Single-slot TTL cache keyed by options + page version. Used to avoid
 * re-extracting the whole DOM for every request while the page is unchanged.
 */
export class SnapshotCache<T> {
  private entry: CacheEntry<T> | null = null;

  constructor(private readonly ttlMs: number = DEFAULT_CACHE_TTL_MS) {}

  get(version: number, key: string, ttlMs?: number): T | null {
    const entry = this.entry;
    if (!entry) return null;
    if (entry.version !== version) return null;
    if (entry.key !== key) return null;
    const ttl = ttlMs ?? this.ttlMs;
    if (ttl <= 0) return null;
    if (Date.now() - entry.createdAt > ttl) return null;
    return entry.value;
  }

  set(value: T, version: number, key: string): void {
    this.entry = { value, createdAt: Date.now(), version, key };
  }

  invalidate(): void {
    this.entry = null;
  }

  get ageMs(): number | null {
    return this.entry ? Date.now() - this.entry.createdAt : null;
  }
}
