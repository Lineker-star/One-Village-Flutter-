// Upload checks done before a file leaves the device. The browser's File.type comes from the file
// name, so it is never trusted: the first bytes decide what the file is, and that sniffed type is
// what gets stored as the object's content type and extension. Storage buckets enforce the same
// size and MIME limits server-side (20261221040000_integrity_and_abuse_limits.sql).

export type SniffedType = "image/jpeg" | "image/png" | "image/gif" | "image/webp" | "image/heic" | "application/pdf";

const EXT: Record<SniffedType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/heic": "heic",
  "application/pdf": "pdf",
};

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export async function sniffType(file: Blob): Promise<SniffedType | null> {
  const b = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const ascii = (from: number, to: number) => String.fromCharCode(...b.slice(from, to));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && ascii(1, 4) === "PNG") return "image/png";
  if (ascii(0, 4) === "GIF8") return "image/gif";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(4, 8) === "ftyp" && /^(heic|heix|hevc|heim|heis|mif1|msf1|avif)$/.test(ascii(8, 12))) return "image/heic";
  if (ascii(0, 5) === "%PDF-") return "application/pdf";
  return null;
}

// Throws a user-facing (French) error unless the file is one of the allowed kinds and small enough.
export async function checkUpload(file: Blob, allow: "image" | "image-or-pdf"): Promise<{ type: SniffedType; ext: string }> {
  if (file.size === 0) throw new Error("Le fichier est vide.");
  if (file.size > MAX_UPLOAD_BYTES) throw new Error("Fichier trop volumineux (10 Mo maximum).");
  const type = await sniffType(file);
  if (!type || (allow === "image" && !type.startsWith("image/"))) {
    throw new Error(allow === "image" ? "Seules les images (JPEG, PNG, WEBP, GIF) sont acceptées." : "Seules les images et les PDF sont acceptés.");
  }
  return { type, ext: EXT[type] };
}
