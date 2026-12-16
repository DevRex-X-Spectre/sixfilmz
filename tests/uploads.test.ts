import { describe, expect, it } from "vitest";
import { MEDIA_KEY_PATTERN } from "../src/content/manifest.js";
import { MULTIPART_PART_SIZE, MULTIPART_THRESHOLD, buildObjectKey, checkUpload, partCount, sanitizeFilename } from "../src/content/uploads.js";

describe("uploads", () => {
  it("sanitises filenames", () => {
    expect(sanitizeFilename("My Film (final).MP4")).toBe("My-Film-final.mp4");
    expect(sanitizeFilename("../../etc/passwd")).toBe("passwd");
    expect(sanitizeFilename("....")).toBe("file");
  });

  it("builds keys that the manifest accepts", () => {
    const key = buildObjectKey("video", crypto.randomUUID(), "Big Reel.mov");
    expect(key).toMatch(/^media\/videos\/[0-9a-f-]+\/Big-Reel\.mov$/);
    expect(MEDIA_KEY_PATTERN.test(key)).toBe(true);
    expect(buildObjectKey("thumbnail", "abcdef12", "c.jpg")).toBe("media/thumbnails/abcdef12/c.jpg");
  });

  it("enforces types and sizes", () => {
    expect(checkUpload("photo", "image/jpeg", 1000)).toBeNull();
    expect(checkUpload("photo", "video/mp4", 1000)).toMatch(/Unsupported/);
    expect(checkUpload("thumbnail", "image/png", 0)).toMatch(/empty/);
    expect(checkUpload("photo", "image/png", 10 * 1024 ** 3)).toMatch(/too large/);
    expect(checkUpload("video", "video/mp4", 5 * 1024 ** 3)).toBeNull();
  });

  it("accepts every media type up to at least 300 MB", () => {
    const size = 300 * 1024 ** 2;
    expect(checkUpload("video", "video/mp4", size)).toBeNull();
    expect(checkUpload("photo", "image/jpeg", size)).toBeNull();
    expect(checkUpload("thumbnail", "image/webp", size)).toBeNull();
    // Files this large use multipart uploads straight to R2.
    expect(size).toBeGreaterThanOrEqual(MULTIPART_THRESHOLD);
  });

  it("splits large files into parts", () => {
    expect(partCount(1)).toBe(1);
    expect(partCount(MULTIPART_PART_SIZE * 3 + 1)).toBe(4);
  });
});
