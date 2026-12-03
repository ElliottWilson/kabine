// A QR code as a PNG image, for e-mails (mail apps show attached pictures, not SVG) and WhatsApp. Grayscale, 8 bit,
// each module `scale` pixels, with the quiet zone around it; compressed with the runtime's zlib (CompressionStream).
import { encode } from "uqr";

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

async function zlib(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** The PNG of a QR code for `text`; about 300 pixels wide for a Pix code. */
export async function qrPng(text: string, scale = 6): Promise<Uint8Array> {
  const { data } = encode(text, { border: 4 });
  const modules = data.length;
  const width = modules * scale;
  // One filter byte (0, none) per row, then one byte per pixel: 0 black, 255 white
  const raw = new Uint8Array(width * (width + 1));
  for (let y = 0; y < width; y++) {
    const row = data[Math.floor(y / scale)]!;
    const offset = y * (width + 1);
    raw[offset] = 0;
    for (let x = 0; x < width; x++) raw[offset + 1 + x] = row[Math.floor(x / scale)] ? 0 : 255;
  }
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, width);
  header[8] = 8; // bit depth
  header[9] = 0; // grayscale
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", await zlib(raw)), chunk("IEND", new Uint8Array())];
  const png = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    png.set(p, at);
    at += p.length;
  }
  return png;
}
