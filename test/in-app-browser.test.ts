// Links tapped in WhatsApp open in its own browser, where nobody is signed in and passkeys are refused: the sign-in
// page has to notice, and give the address for the real browser.
import { describe, expect, it } from "vitest";
import { isInAppBrowser, outsideHref } from "../shared/in-app-browser";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const ANDROID = "Mozilla/5.0 (Linux; Android 15; SM-S921B";
const SAFARI = `${IPHONE} Version/18.6 Mobile/15E148 Safari/604.1`;
const CHROME = `${ANDROID}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36`;

describe("in-app browsers", () => {
  it("recognizes WhatsApp and other apps on iPhone and Android", () => {
    expect(isInAppBrowser(`${IPHONE} Mobile/15E148 WAiOS/2.25`, false)).toBe(true);
    expect(isInAppBrowser(`${IPHONE} Mobile/15E148`, false)).toBe(true);
    expect(isInAppBrowser(`${CHROME} WA4A/2.25`, false)).toBe(true);
    expect(isInAppBrowser(`${ANDROID}; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36`, false)).toBe(true);
  });

  it("leaves Safari, Chrome, a computer and the installed app alone", () => {
    expect(isInAppBrowser(SAFARI, false)).toBe(false);
    expect(isInAppBrowser(`${IPHONE} CriOS/131.0 Mobile/15E148 Safari/604.1`, false)).toBe(false);
    expect(isInAppBrowser(CHROME, false)).toBe(false);
    expect(isInAppBrowser("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Safari/605.1.15", false)).toBe(false);
    // From the Home Screen the iPhone leaves "Safari/" out too
    expect(isInAppBrowser(`${IPHONE} Mobile/15E148`, true)).toBe(false);
  });

  it("gives the address for the real browser", () => {
    expect(outsideHref("https://clube.example.org/termine/12?x=1", IPHONE)).toBe("x-safari-https://clube.example.org/termine/12?x=1");
    expect(outsideHref("https://clube.example.org/einladung#abc", IPHONE)).toBe("x-safari-https://clube.example.org/einladung#abc");
    expect(outsideHref("https://clube.example.org/termine/12?x=1", CHROME)).toBe("intent://clube.example.org/termine/12?x=1#Intent;scheme=https;end");
    expect(outsideHref("https://clube.example.org/einladung#abc", CHROME)).toBeNull();
  });
});
