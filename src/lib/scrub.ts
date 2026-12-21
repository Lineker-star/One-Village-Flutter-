// Scrubbing shared by the browser error reporter and the server endpoint that receives reports.

const KNOWN_ROUTES = new Set(["pro", "company", "job", "download"]);

// Replaces anything that could identify a person or unlock an account.
export function scrubText(input: unknown, max = 500): string {
  let s = String(input ?? "");
  s = s
    .replace(/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g, "[jwt]")
    .replace(/\b(sb_(?:publishable|secret)_|sk_|pk_|AIza)[A-Za-z0-9_-]{8,}/g, "[key]")
    .replace(/\b(bearer|token|apikey|api_key|password|secret|code)(["'\s:=]+)[^\s"'&,;]+/gi, "$1$2[redacted]")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
    .replace(/https?:\/\/[^\s)'"]+/g, (url) => {
      try {
        const u = new URL(url);
        return `${u.origin}/[path]`;
      } catch {
        return "[url]";
      }
    })
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "[id]")
    .replace(/\+?\d[\d\s().-]{6,}\d/g, "[number]")
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, "[long-token]");
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

// A coarse name for where the error happened: never the path itself.
export function routeName(pathname: string): string {
  const first = pathname.split("/").filter(Boolean)[0] || "";
  if (!first) return "app";
  return KNOWN_ROUTES.has(first) ? first : "other";
}
