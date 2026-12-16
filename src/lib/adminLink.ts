// The admin console lives at /console/<secret>. Only the SHA-256 of the secret is stored here, so
// neither this public repository nor the site's JavaScript reveals the link. The link only hides the
// door: the password, 2FA and database policies are what protect it.
// To change it, pick a new random secret and replace this hash:
//   node -e "const c=require('crypto'),s=c.randomBytes(24).toString('base64url');console.log(s,c.createHash('sha256').update(s).digest('hex'))"
const LINK_SHA256 = "837df93eee5bbbf5b28d17ef629011242ef080bbc81a5073e9e750ce0ca31ead";

export function adminSecretFromPath(path: string): string | null {
  return path.match(/^\/console\/([A-Za-z0-9_-]{20,64})\/?$/)?.[1] || null;
}

export async function isAdminLink(secret: string): Promise<boolean> {
  if (!window.crypto?.subtle) return false;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("") === LINK_SHA256;
}
