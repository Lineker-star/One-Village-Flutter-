/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

// Client-side image downscaling. Phone photos are routinely 3–8 MB; re-encoding them to a bounded
// JPEG before upload keeps chat images fast on mobile data and keeps AI vision requests under the
// server's body limit. GIFs are returned untouched (re-encoding would drop the animation).

export interface CompressedImage {
  blob: Blob;
  mimeType: string;
  width: number;
  height: number;
}

function loadImage(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("unreadable image")); };
    img.src = url;
  });
}

export async function compressImage(file: File | Blob, maxDim = 1600, quality = 0.82): Promise<CompressedImage> {
  const type = (file as File).type || "image/jpeg";
  if (type === "image/gif") return { blob: file, mimeType: type, width: 0, height: 0 };
  const img = await loadImage(file);
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return { blob: file, mimeType: type, width, height };
  // JPEG has no alpha: paint white first so transparent PNGs don't turn black.
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", quality));
  // Keep the original if re-encoding somehow made it bigger (small, already-optimised files).
  if (!blob || (blob.size >= file.size && scale === 1)) return { blob: file, mimeType: type, width, height };
  return { blob, mimeType: "image/jpeg", width, height };
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
