import "server-only";
import { createHash } from "node:crypto";

/** 締結した本文の改ざん検知用ハッシュ(SHA-256, hex) */
export function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}
