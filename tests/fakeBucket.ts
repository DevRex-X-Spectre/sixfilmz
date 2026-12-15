import type { Bucket } from "../server/store";

type Entry = { body: string; etag: string; uploaded: Date };

/** In-memory stand-in for the subset of R2Bucket the server uses. */
export class FakeBucket {
  readonly objects = new Map<string, Entry>();
  private counter = 0;
  /** Called before each conditional put; lets tests simulate a concurrent writer. */
  beforePut?: (key: string) => void;

  asBucket(): Bucket {
    return this as unknown as Bucket;
  }

  write(key: string, body: string): Entry {
    this.counter += 1;
    const entry = { body, etag: `etag-${this.counter}`, uploaded: new Date(Date.UTC(2026, 0, 1, 0, 0, this.counter)) };
    this.objects.set(key, entry);
    return entry;
  }

  async get(key: string) {
    const entry = this.objects.get(key);
    if (!entry) return null;
    return { etag: entry.etag, text: async () => entry.body };
  }

  async head(key: string) {
    const entry = this.objects.get(key);
    return entry ? { key, etag: entry.etag } : null;
  }

  async put(key: string, value: string, options?: { onlyIf?: { etagMatches?: string } }) {
    this.beforePut?.(key);
    const expected = options?.onlyIf?.etagMatches;
    if (expected !== undefined && this.objects.get(key)?.etag !== expected) return null;
    const entry = this.write(key, value);
    return { key, etag: entry.etag, size: value.length };
  }

  async delete(keys: string | string[]) {
    for (const key of Array.isArray(keys) ? keys : [keys]) this.objects.delete(key);
  }

  async list(options: { prefix?: string }) {
    const objects = [...this.objects.entries()]
      .filter(([key]) => key.startsWith(options.prefix ?? ""))
      .map(([key, entry]) => ({ key, uploaded: entry.uploaded, size: entry.body.length }));
    return { objects, truncated: false, cursor: undefined };
  }
}
