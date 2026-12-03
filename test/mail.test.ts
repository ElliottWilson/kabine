// Mail settings and sending: Cloudflare binding or the club's SMTP server. Addresses invented.
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mailer } from "../worker/domain/email-login";
import { deliver, legalFooter, loadMailSettings, transports } from "../worker/domain/mail";
import { saveClub } from "../worker/domain/club";
import { withLocale } from "../worker/i18n";
import { api, exec, freshDb, loginAs, person, season } from "./helpers";

let adminCookie: string;
let admin: number;

beforeEach(async () => {
  await freshDb();
  await season();
  admin = await person("Ada", { admin: true });
  adminCookie = await loginAs(admin);
});
afterEach(() => vi.restoreAllMocks());

describe("E-Mail-Versand", () => {
  it("SMTP: Passwort verschlüsselt gespeichert, nie ausgeliefert, beim Versand entschlüsselt", async () => {
    const smtp = { host: "smtp.example.org", port: 587, security: "starttls", user: "verein@example.org", password: "geheim" };
    const res = await api("/admin/mail", { method: "PUT", cookie: adminCookie, body: { mode: "smtp", from: "app@example.org", smtp } });
    expect(res.status).toBe(200);
    expect(res.body.smtp).toEqual({ host: "smtp.example.org", port: 587, security: "starttls", user: "verein@example.org", hasPassword: true });
    expect(JSON.stringify(res.body)).not.toContain("geheim");
    const stored = await env.DB.prepare("SELECT value FROM app_meta WHERE key = 'mail'").first<{ value: string }>();
    expect(stored!.value).not.toContain("geheim");
    // Speichern ohne Passwort behält das bisherige
    await api("/admin/mail", { method: "PUT", cookie: adminCookie, body: { mode: "smtp", from: "app@example.org", smtp: { ...smtp, password: "" } } });
    const sent: any[] = [];
    vi.spyOn(transports, "smtp").mockImplementation(async (config, msg) => void sent.push({ config, msg }));
    await deliver(env, { to: "mia@example.org", subject: "Hallo", text: "Test" });
    expect(sent[0].config).toMatchObject({ host: "smtp.example.org", password: "geheim", security: "starttls" });
    expect(sent[0].msg).toMatchObject({ from: { email: "app@example.org", name: "Kabine" }, to: "mia@example.org" });
  });

  it("every e-mail has an HTML version in the club's frame: a link alone on its line as a button, a code large", async () => {
    const smtp = { host: "smtp.example.org", port: 587, security: "starttls", user: "u", password: "p" };
    await api("/admin/mail", { method: "PUT", cookie: adminCookie, body: { mode: "smtp", from: "app@example.org", smtp } });
    await saveClub(env.DB, {
      name: "Carioca <Rugby>",
      colors: { primary: "#002c44", accent: "#790421" },
      legalNoticeUrl: "https://example.org/legal",
      privacyUrl: "https://example.org/privacy",
    });
    const sent: any[] = [];
    vi.spyOn(transports, "smtp").mockImplementation(async (_config, msg) => void sent.push(msg));
    const text = "Hello,\n\nyour code:\n\n    123456\n\nOr open this link:\nhttps://app.example.org/email#abc\n\nHelp at https://example.org/help.\n\n-- \nFrom: Ada";
    await deliver(env, { to: "mia@example.org", subject: "Your code", text, locale: "en" });
    const html: string = sent[0].html;
    expect(html).toContain("Carioca &lt;Rugby&gt;");
    expect(html).toContain("border-top:6px solid #002c44");
    expect(html).toContain("/icons/icon-192.png");
    expect(html).toContain('letter-spacing:4px">123456</p>');
    expect(html).toContain('<p style="margin:0 0 14px">Or open this link:</p>');
    expect(html).toMatch(/<td style="border-radius:8px;background:#002c44"><a href="https:\/\/app\.example\.org\/email#abc"[^>]*>Open in the app<\/a>/);
    expect(html).toContain('<a href="https://example.org/help" style="color:inherit">https://example.org/help</a>.');
    expect(html).toContain('color:#666;font-size:13px">From: Ada</p>');
    expect(html).toContain('<a href="https://example.org/legal" style="color:#666">Legal notice</a> &middot; <a href="https://example.org/privacy" style="color:#666">Privacy policy</a>');
    // The text stays as it was, with the footer
    const footer = withLocale("en", () => legalFooter({ legalNoticeUrl: "https://example.org/legal", privacyUrl: "https://example.org/privacy" }));
    expect(sent[0].text).toBe(`${text}${footer}`);
    // A sender's own HTML version goes into the same frame; in the recipient's language
    await deliver(env, { to: "mia@example.org", subject: "Fee", text: "t", html: "<p>Own</p>", locale: "pt" });
    expect(sent[1].html).toContain("<p>Own</p>");
    expect(sent[1].html).toContain("Carioca &lt;Rugby&gt;");
    expect(sent[1].html).toContain(">Política de privacidade</a>");
  });

  it("prüft die Eingaben und lässt nur Admins", async () => {
    const other = await loginAs(await person("Pia"));
    expect((await api("/admin/mail", { cookie: other })).status).toBe(403);
    expect((await api("/admin/mail", { method: "PUT", cookie: adminCookie, body: { mode: "smtp", from: "app@example.org" } })).status).toBe(400);
    const badHost = { host: "https://smtp", port: 587, security: "starttls", user: "u", password: "p" };
    expect((await api("/admin/mail", { method: "PUT", cookie: adminCookie, body: { mode: "smtp", from: "app@example.org", smtp: badHost } })).status).toBe(400);
    expect((await api("/admin/mail", { method: "PUT", cookie: adminCookie, body: { mode: "off", from: "" } })).status).toBe(200);
    expect((await loadMailSettings(env)).mode).toBe("off");
  });

  it("Testmail an die eigene bestätigte Adresse, Fehler mit Grund", async () => {
    expect((await api("/admin/mail/test", { cookie: adminCookie, body: {} })).status).toBe(400);
    await exec("UPDATE accounts SET email = 'ada@example.org', email_verified_at = '2026-01-01T00:00:00Z' WHERE person_id = ?", admin);
    const mails: any[] = [];
    vi.spyOn(mailer, "send").mockImplementation(async (_e, m) => void mails.push(m));
    const ok = await api("/admin/mail/test", { cookie: adminCookie, body: {} });
    expect(ok.body).toMatchObject({ ok: true, to: "ada@example.org" });
    expect(mails[0].to).toBe("ada@example.org");
    vi.spyOn(mailer, "send").mockRejectedValue(new Error("535 Authentication failed"));
    const failed = await api("/admin/mail/test", { cookie: adminCookie, body: {} });
    expect(failed.body.error.code).toBe("mail_failed");
    expect(failed.body.error.message).toContain("535");
  });

  it("hängt Impressum und Datenschutzerklärung des Vereins an, in der Sprache des Empfängers", async () => {
    expect(legalFooter({ legalNoticeUrl: null, privacyUrl: null })).toBe("");
    await saveClub(env.DB, { legalNoticeUrl: "https://sv-musterstadt.example/impressum", privacyUrl: "https://sv-musterstadt.example/datenschutz" });
    await api("/admin/mail", { method: "PUT", cookie: adminCookie, body: { mode: "smtp", from: "app@example.org", smtp: { host: "smtp.example.org", port: 587, security: "starttls", user: "u", password: "p" } } });
    const sent: any[] = [];
    vi.spyOn(transports, "smtp").mockImplementation(async (_config, msg) => void sent.push(msg));
    await deliver(env, { to: "mia@example.org", subject: "Hello", text: "Test\n", locale: "en" });
    await withLocale("en", () => deliver(env, { to: "mia@example.org", subject: "Hallo", text: "Test\n", locale: "de" }));
    expect(sent[0].text).toBe("Test\n\n-- \nLegal notice: https://sv-musterstadt.example/impressum\nPrivacy policy: https://sv-musterstadt.example/datenschutz\n");
    expect(sent[1].text).toContain("Impressum: https://sv-musterstadt.example/impressum");
    expect(sent[1].text).toContain("Datenschutzerklärung: https://sv-musterstadt.example/datenschutz");
  });
});
