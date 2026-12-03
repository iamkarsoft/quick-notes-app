/** Pasted/dropped images are embedded in the note HTML as data URLs so they travel with sync and GitHub backups. */

const MAX_DIMENSION = 1600;
const MAX_PNG_BYTES = 1_500_000;

export function imageFilesFrom(list: FileList | null | undefined): File[] {
  return Array.from(list ?? []).filter((file) => file.type.startsWith("image/"));
}

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("Couldn't read image"));
    reader.readAsDataURL(file);
  });
}

/** Downscales large images (longest side ≤ 1600px) so notes.json stays a manageable size. */
export async function imageFileToDataUrl(file: File): Promise<string> {
  // Canvas would flatten animated GIFs and SVGs, so keep those as-is.
  if (file.type === "image/gif" || file.type === "image/svg+xml") return readAsDataUrl(file);

  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_DIMENSION / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && file.size <= MAX_PNG_BYTES) {
    bitmap.close();
    return readAsDataUrl(file);
  }

  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();

  if (file.type === "image/png") {
    const png = canvas.toDataURL("image/png");
    if (png.length * 0.75 <= MAX_PNG_BYTES) return png;
  }
  return canvas.toDataURL("image/jpeg", 0.85);
}
