import type { ObjectInfo, ObjectStore, PutTextOptions } from "../server/r2.js";

type Entry = { body: string; etag: string; uploaded: Date; contentType?: string; size: number };

/** In-memory stand-in for an R2 bucket, honouring S3 conditional-write semantics. */
export class FakeBucket implements ObjectStore {
  readonly objects = new Map<string, Entry>();
  private counter = 0;
  /** Called before each put; lets tests simulate a concurrent writer. */
  beforePut?: (key: string) => void;

  write(key: string, body: string, extra: { contentType?: string; size?: number } = {}): Entry {
    this.counter += 1;
    const entry = {
      body,
      etag: `etag-${this.counter}`,
      uploaded: new Date(Date.UTC(2026, 0, 1, 0, 0, this.counter)),
      contentType: extra.contentType,
      size: extra.size ?? body.length,
    };
    this.objects.set(key, entry);
    return entry;
  }

  async getText(key: string) {
    const entry = this.objects.get(key);
    return entry ? { body: entry.body, etag: entry.etag } : null;
  }

  async head(key: string): Promise<ObjectInfo | null> {
    const entry = this.objects.get(key);
    return entry ? { key, size: entry.size, etag: entry.etag, contentType: entry.contentType } : null;
  }

  async putText(key: string, body: string, options: PutTextOptions) {
    this.beforePut?.(key);
    const existing = this.objects.get(key);
    if (options.ifMatch !== undefined && existing?.etag !== options.ifMatch) return null;
    if (options.ifNoneMatch === "*" && existing) return null;
    const entry = this.write(key, body, { contentType: options.contentType });
    return { etag: entry.etag };
  }

  async deleteMany(keys: string[]) {
    for (const key of keys) this.objects.delete(key);
  }

  async list(prefix: string): Promise<ObjectInfo[]> {
    return [...this.objects.entries()]
      .filter(([key]) => key.startsWith(prefix))
      .map(([key, entry]) => ({ key, size: entry.size, etag: entry.etag, lastModified: entry.uploaded.toISOString() }));
  }
}
