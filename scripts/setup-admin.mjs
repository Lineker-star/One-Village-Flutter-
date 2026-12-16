// Creates (or promotes) an admin account in Supabase. Run it yourself, in your own terminal:
//
//   node --env-file=.env.local scripts/setup-admin.mjs you@example.com
//
// Needs SUPABASE_SERVICE_ROLE_KEY in .env.local. The password is typed at a hidden prompt, so it
// never lands in this (public) repository, in shell history, or in a log.
import { createClient } from "@supabase/supabase-js";
import readline from "node:readline";

const email = (process.argv[2] || "").trim().toLowerCase();
const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const die = (m) => { console.error(`\n✗ ${m}`); process.exit(1); };

if (!/^\S+@\S+\.\S+$/.test(email)) die("Usage: node --env-file=.env.local scripts/setup-admin.mjs you@example.com");
if (!url) die("VITE_SUPABASE_URL is missing from .env.local.");
if (!key) die("SUPABASE_SERVICE_ROLE_KEY is missing from .env.local (Supabase → Project Settings → API Keys).");
if (!process.stdin.isTTY) die("Run this in an interactive terminal.");

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    let muted = false;
    const write = rl._writeToOutput.bind(rl);
    rl._writeToOutput = (s) => { if (!muted) write(s); };
    rl.question(question, (answer) => { rl.close(); process.stdout.write("\n"); resolve(answer); });
    muted = true;
  });
}

const db = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });

let existing = null;
for (let page = 1; !existing; page++) {
  const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
  if (error) die(`Supabase refused the request: ${error.message}`);
  existing = data.users.find((u) => u.email?.toLowerCase() === email) || null;
  if (data.users.length < 1000) break;
}

console.log(`Project: ${url}`);
console.log(existing ? `${email} already exists: its password will be replaced and it becomes an admin.` : `${email} will be created as an admin.`);
const password = await askHidden("Admin password (hidden, min. 12 characters): ");
if (password.length < 12) die("Use at least 12 characters.");
if ((await askHidden("Type it again: ")) !== password) die("The two passwords do not match.");

const { data, error } = existing
  ? await db.auth.admin.updateUserById(existing.id, { password, email_confirm: true })
  : await db.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: "Admin One Village" } });
if (error) die(error.message);

const { data: rows, error: roleError } = await db
  .from("profiles")
  .update({ role: "admin", role_confirmed: true })
  .eq("id", data.user.id)
  .select("id");
if (roleError) die(`Account ready, but the admin role was not set: ${roleError.message}`);
if (!rows?.length) die("Account ready, but it has no row in profiles, so the admin role was not set.");

console.log(`\n✓ ${email} is an admin. Open your secret link, sign in, and scan the QR code to turn on 2FA.`);
process.exit(0);
