// Transactional e-mail through Resend (https://resend.com). Enabled when RESEND_API_KEY and
// EMAIL_FROM (e.g. "One Village <noreply@onevillage.site>", on a domain verified at Resend) are set.
// Every value placed in the HTML is escaped first.
type Lang = "fr" | "en";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

/** Tagged template: every interpolated value is HTML-escaped, so nothing can be inserted raw. */
function html(strings: TemplateStringsArray, ...values: string[]): string {
  return strings.reduce((out, part, i) => out + part + (i < values.length ? esc(values[i]) : ""), "");
}

export function reminderEmailHtml(t: { title: string; body: string; cta: string }, link: string, lang: Lang) {
  const notice = lang === "fr"
    ? "One Village ne vous demandera jamais votre mot de passe ni votre code Mobile Money."
    : "One Village will never ask for your password or Mobile Money PIN.";
  return html`<!doctype html><html lang="${lang}"><body style="margin:0;background:#F5F1E6;font-family:Arial,Helvetica,sans-serif;color:#2b1d0e">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" style="max-width:520px;background:#ffffff;border-radius:16px;padding:28px" cellpadding="0" cellspacing="0"><tr><td>
<p style="margin:0 0 4px;font-size:13px;color:#8a6a3b;font-weight:bold">One Village</p>
<h1 style="margin:0 0 16px;font-size:20px;color:#11211A">${t.title}</h1>
<p style="margin:0 0 24px;font-size:15px;line-height:1.55">${t.body}</p>
<a href="${link}" style="display:inline-block;background:#E8A317;color:#11211A;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:12px">${t.cta}</a>
<p style="margin:24px 0 0;font-size:12px;color:#8a6a3b">${notice}</p>
</td></tr></table></td></tr></table></body></html>`;
}

export function emailConfigured(): boolean {
  return !!(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
}

export async function sendEmail(to: string, subject: string, html: string, text: string): Promise<boolean> {
  const resp = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [to], subject, html, text }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!resp.ok) {
    const detail = await resp.text().catch(() => "");
    console.warn(`[kyc-reminders] e-mail refused: ${resp.status} ${detail.slice(0, 160)}`);
  }
  return resp.ok;
}

