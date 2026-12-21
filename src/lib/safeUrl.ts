// Links typed in by users (company website, social / portfolio links) end up in <a href>. Only
// http(s) URLs may: a "javascript:" or "data:" URL would run code in the visitor's session.
// A bare domain ("example.com") is accepted and given https://.
export function safeExternalUrl(raw: string | null | undefined): string | undefined {
  const value = String(raw ?? "").trim();
  if (!value || value.length > 2048) return undefined;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
    if (!url.hostname.includes(".")) return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
}

// Keeps only links with a safe URL (normalised), trimming labels.
export function safeLinkList<T extends { url: string; label?: string }>(links: T[] | null | undefined, max = 10): T[] {
  return (links || [])
    .map((l) => ({ ...l, url: safeExternalUrl(l?.url) ?? "", ...(l?.label !== undefined ? { label: String(l.label).trim().slice(0, 60) } : {}) }))
    .filter((l) => l.url)
    .slice(0, max) as T[];
}
