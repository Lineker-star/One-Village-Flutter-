// Request-body schemas for the public API. Each route parses its body through validateBody(): a body
// that doesn't match is refused with 400 before any handler code (or AI / database call) runs, and
// the handler receives the parsed, size-capped value instead of whatever the client sent.
import type express from "express";
import { z } from "zod";

const uuid = z.string().uuid();
const lang = z.string().max(8).optional(); // handlers treat anything but "en" as French
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const schemas = {
  aiSearch: z.object({ query: z.string().trim().min(1).max(500), lang }),

  aiGuide: z.object({
    prompt: z.string().trim().min(1).max(6000),
    task: z.string().max(20).optional(), // translate | polish | pricing | chat
    targetLang: z.string().max(40).optional(),
    lang,
  }),

  aiFeedback: z.object({
    rating: z.union([z.literal(1), z.literal(-1)]),
    feature: z.enum(["chat", "vision", "guide"]).optional(),
    lang,
    comment: z.string().trim().max(500).optional(),
  }),

  chat: z.object({
    sessionId: z.string().max(64).optional(),
    lang,
    // Each turn is shape-checked and trimmed by cleanTurns(); here only the count is bounded.
    messages: z.array(z.unknown()).min(1).max(400),
  }),

  aiVision: z.object({
    // ~6 MB of base64 at most (the JSON body limit for this route is 6 MB as well).
    imageBase64: z.string().min(16).max(8_400_000),
    mimeType: z.string().regex(/^image\/(jpeg|png|webp|gif|heic|heif)$/).optional(),
    prompt: z.string().max(1000).optional(),
    lang,
  }),

  pushSubscribe: z.object({
    endpoint: z.string().url().startsWith("https://").max(1000),
    keys: z.object({ p256dh: z.string().max(200).optional(), auth: z.string().max(100).optional() }).optional(),
    userAgent: z.string().max(300).optional(),
  }),

  pushUnsubscribe: z.object({
    endpoint: z.string().min(1).max(1000),
    keys: z.object({ auth: z.string().max(100).optional() }).optional(),
  }),

  // Anonymous analytics event (server/analytics.ts). Unknown values are mapped to "other" there.
  trackEvent: z.object({
    e: z.enum(["visit", "view", "pwa_install", "install_prompt", "seen"]),
    v: z.string().max(20).optional(),
    p: z.string().max(20).optional(),
    r: z.string().max(500).optional(),
    s: z.string().max(60).optional(),
    l: z.string().max(8).optional(),
    c: z.string().max(60).optional(),
    n: z.boolean().optional(),
    o: z.string().max(20).optional(),
  }),

  clientError: z.object({
    kind: z.enum(["error", "rejection", "render"]),
    name: z.string().max(60),
    message: z.string().max(500),
    stack: z.string().max(3000),
    route: z.string().max(20),
  }),

  pushEvent: z.object({
    type: z.enum(["chat_message", "booking_created", "booking_status", "job_application", "review", "review_response"]),
    id: uuid,
  }),

  referral: z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{3,20}$/) }),

  promotedAd: z
    .object({
      mediaUrl: z.string().url().startsWith("https://").max(1000),
      mediaType: z.enum(["image", "video"]).optional(),
      placement: z.string().trim().min(1).max(40),
      budgetFCFA: z.coerce.number().positive().max(100_000_000),
      startDate: isoDay,
      endDate: isoDay,
    })
    .refine((v) => v.endDate >= v.startDate, { message: "endDate must not be before startDate" }),

  promotedAdPay: z.object({
    paymentMethod: z.string().trim().min(1).max(40),
    paymentPhone: z.string().trim().regex(/^[0-9+() .-]{6,30}$/),
  }),

  adminPushBroadcast: z.object({
    title: z.string().trim().min(1).max(80),
    body: z.string().max(240).optional(),
    url: z.string().max(300).regex(/^\/(?!\/)/).optional(), // in-app path only: no open redirect
    data: z.record(z.string(), z.unknown()).optional(),
    city: z.string().max(80).optional(),
  }),

  adminPushSend: z.object({
    userIds: z.array(uuid).max(1000).optional(),
    broadcast: z.boolean().optional(),
    title: z.string().trim().min(1).max(80),
    body: z.string().max(240).optional(),
    data: z.record(z.string(), z.unknown()).optional(),
  }),
};

// Express middleware: replaces req.body with the parsed value, or answers 400.
export function validateBody(schema: z.ZodType) {
  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const parsed = schema.safeParse(req.body ?? {});
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path.join(".") || "body";
      return res.status(400).json({ error: `Requête invalide (${field}).` });
    }
    req.body = parsed.data;
    next();
  };
}

// Route params named :id must be UUIDs everywhere (providers, ads, accounts, bookings, ...).
export function requireUuidParam(req: express.Request, res: express.Response, next: express.NextFunction, value: string) {
  if (!uuid.safeParse(value).success) return res.status(400).json({ error: "Identifiant invalide." });
  next();
}

// The file really is the image type it claims to be (checks the first bytes, not just the label).
export function imageMagicMatches(base64: string): boolean {
  const head = Buffer.from(base64.slice(0, 64), "base64");
  const hex = head.subarray(0, 12).toString("hex");
  return (
    hex.startsWith("ffd8ff") || // JPEG
    hex.startsWith("89504e470d0a1a0a") || // PNG
    hex.startsWith("47494638") || // GIF
    (hex.startsWith("52494646") && head.subarray(8, 12).toString("ascii") === "WEBP") || // WEBP
    (head.subarray(4, 8).toString("ascii") === "ftyp" && /^(heic|heix|hevc|heim|heis|mif1|msf1|avif)$/.test(head.subarray(8, 12).toString("ascii"))) // HEIC / HEIF
  );
}
