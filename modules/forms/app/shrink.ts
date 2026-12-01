// Photos of documents are shrunk on the device before the upload: at most 2000 px on the long side (still readable),
// JPEG, at most 1.5 MB. PDFs are uploaded as they are, up to the module's limit.
import { t } from "@lingui/core/macro";
import { MAX_FILE_BYTES } from "../types";

const MAX_SIDE = 2000;
const MAX_BYTES = 1_500_000;

function loadImage(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(t`The picture could not be opened. Please choose a photo in JPEG, PNG, WebP or HEIC format, or a PDF.`));
    };
    img.src = url;
  });
}

const toBlob = (canvas: HTMLCanvasElement, quality: number) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));

/** The file to upload: a shrunk JPEG for photos, the PDF as it is. Throws with a message for the person. */
export async function prepareUpload(file: File): Promise<Blob> {
  if (file.type === "application/pdf") {
    if (file.size > MAX_FILE_BYTES) throw new Error(t`The PDF may be at most 1.8 MB. A photo of the document works too.`);
    return file;
  }
  const img = await loadImage(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  for (const quality of [0.85, 0.72, 0.6, 0.5]) {
    const blob = await toBlob(canvas, quality);
    if (blob && blob.size <= MAX_BYTES) return blob;
  }
  throw new Error(t`The photo is too large even after shrinking. Please take it again from closer up.`);
}
