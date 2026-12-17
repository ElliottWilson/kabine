// Is a page open inside another app's browser (WhatsApp, Instagram …), and its address for the real browser
// (src/in-app-browser.tsx). Without browser globals, so it can be tested.

/** WAiOS, WA4A: WhatsApp; FBAN, FBAV: Facebook, Messenger; "; wv)": any app's WebView on Android */
const APPS = /\b(WAiOS|WA4A|FBAN|FBAV|Instagram)\b|; wv\)/;
const IOS = /iPhone|iPad|iPod/;

/** standalone: the installed app, which on the iPhone looks the same. Only other apps' browsers leave "Safari/" out. */
export function isInAppBrowser(ua: string, standalone: boolean): boolean {
  return !standalone && (APPS.test(ua) || (IOS.test(ua) && !/Safari\//.test(ua)));
}

/**
 * The same address for the real browser: Safari on the iPhone; on Android the default browser, or the installed app
 * itself. null on Android for links with a secret after the # (an intent has no place for it).
 */
export function outsideHref(url: string, ua: string): string | null {
  const { protocol, host, pathname, search, hash } = new URL(url);
  if (IOS.test(ua)) return `x-safari-${url}`;
  return hash ? null : `intent://${host}${pathname}${search}#Intent;scheme=${protocol.replace(":", "")};end`;
}
