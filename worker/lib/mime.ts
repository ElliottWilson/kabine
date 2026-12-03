// Builds an e-mail as RFC 5322/MIME text for sending over SMTP: UTF-8 text body (base64), optionally an HTML version
// (multipart/alternative) with pictures shown in it (multipart/related, referenced as cid:<contentId>), and
// attachments (multipart/mixed). Header words with non-ASCII characters use RFC 2047 encoding.

export interface MimeMessage {
  from: { email: string; name?: string };
  to: string;
  subject: string;
  text: string;
  /** An HTML version next to the text, for mail apps that show it */
  html?: string;
  replyTo?: string;
  /** With a contentId: shown in the HTML (<img src="cid:…">) instead of attached */
  attachments?: MailAttachment[];
  /** Fixed values for tests. */
  date?: Date;
  messageId?: string;
  boundary?: string;
}

export interface MailAttachment {
  content: ArrayBuffer | Uint8Array;
  filename: string;
  type: string;
  contentId?: string;
}

const encoder = new TextEncoder();

function base64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Base64 in lines of 76 characters. */
function base64Lines(bytes: Uint8Array): string {
  return (base64(bytes).match(/.{1,76}/g) ?? []).join("\r\n");
}

/** RFC 2047 encoded word if needed. */
export function encodeHeaderWord(value: string): string {
  // eslint-disable-next-line no-control-regex
  if (/^[\x20-\x7e]*$/.test(value)) return value;
  return `=?UTF-8?B?${base64(encoder.encode(value))}?=`;
}

function address(a: { email: string; name?: string }): string {
  if (!a.name) return `<${a.email}>`;
  const name = /^[\w .-]*$/.test(a.name) ? `"${a.name}"` : encodeHeaderWord(a.name);
  return `${name} <${a.email}>`;
}

function assertHeaderSafe(value: string): void {
  if (/[\r\n]/.test(value)) throw new Error("Line break in a mail header");
}

export function buildMime(msg: MimeMessage): string {
  for (const v of [msg.to, msg.subject, msg.from.email, msg.from.name ?? "", msg.replyTo ?? ""]) assertHeaderSafe(v);
  const domain = msg.from.email.split("@")[1] ?? "localhost";
  const id = msg.messageId ?? `${crypto.randomUUID()}@${domain}`;
  const headers = [
    `From: ${address(msg.from)}`,
    `To: <${msg.to}>`,
    `Subject: ${encodeHeaderWord(msg.subject)}`,
    `Date: ${(msg.date ?? new Date()).toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: <${id}>`,
    ...(msg.replyTo ? [`Reply-To: <${msg.replyTo}>`] : []),
    "MIME-Version: 1.0",
  ];
  const textPart = ['Content-Type: text/plain; charset="utf-8"', "Content-Transfer-Encoding: base64", "", base64Lines(encoder.encode(msg.text))].join("\r\n");
  const inline = msg.html ? (msg.attachments ?? []).filter((a) => a.contentId) : [];
  const attached = (msg.attachments ?? []).filter((a) => !inline.includes(a));
  if (!msg.html && !attached.length) return [...headers, textPart].join("\r\n") + "\r\n";

  const base = msg.boundary ?? `kabine-${crypto.randomUUID()}`;
  // Text and HTML as alternatives; the HTML with its pictures as one related part; around them the attachments
  let body = textPart;
  if (msg.html) {
    const htmlPart = ['Content-Type: text/html; charset="utf-8"', "Content-Transfer-Encoding: base64", "", base64Lines(encoder.encode(msg.html))].join("\r\n");
    body = multipart("alternative", `${base}-alt`, [textPart, htmlPart]);
    if (inline.length) body = multipart("related", `${base}-rel`, [body, ...inline.map((a) => filePart(a, "inline"))]);
  }
  if (attached.length) body = multipart("mixed", base, [body, ...attached.map((a) => filePart(a, "attachment"))]);
  return [...headers, body, ""].join("\r\n");
}

/** A multipart body with its Content-Type header. */
function multipart(kind: "mixed" | "alternative" | "related", boundary: string, parts: string[]): string {
  return [`Content-Type: multipart/${kind}; boundary="${boundary}"`, "", ...parts.map((p) => `--${boundary}\r\n${p}`), `--${boundary}--`].join("\r\n");
}

function filePart(a: MailAttachment, disposition: "inline" | "attachment"): string {
  assertHeaderSafe(a.filename);
  assertHeaderSafe(a.type);
  const bytes = a.content instanceof Uint8Array ? a.content : new Uint8Array(a.content);
  const name = encodeHeaderWord(a.filename).replaceAll('"', "");
  const id = disposition === "inline" && a.contentId ? a.contentId.replace(/[^A-Za-z0-9._@-]/g, "") : null;
  return [
    `Content-Type: ${a.type}; name="${name}"`,
    `Content-Disposition: ${disposition}; filename="${name}"`,
    ...(id ? [`Content-ID: <${id}>`] : []),
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(bytes),
  ].join("\r\n");
}

/** SMTP transparency: lines starting with a dot get a second dot (RFC 5321 4.5.2). */
export function dotStuff(data: string): string {
  return data.replace(/(^|\r\n)\./g, "$1..");
}
