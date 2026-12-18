/** Longest side, in pixels, of a dish photo once shrunk: plenty for the websites' cards. */
const MAX_SIDE = 1600;
/** Files this small, of a type the server takes, are uploaded as they are. */
const KEEP_BYTES = 1.5 * 1024 * 1024;
const SERVER_TYPES = /\.(jpe?g|png|webp)$/i;

export class UnreadableImageError extends Error {}

async function decode(
  file: File,
): Promise<{ image: CanvasImageSource; width: number; height: number }> {
  if ("createImageBitmap" in window) {
    try {
      const bitmap = await createImageBitmap(file);
      return { image: bitmap, width: bitmap.width, height: bitmap.height };
    } catch {
      // fall through to <img>, which some browsers decode more formats with
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { image: img, width: img.naturalWidth, height: img.naturalHeight };
  } catch {
    throw new UnreadableImageError("unreadable image");
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * A photo ready to upload: phone photos (often 5-15 MB, sometimes .heic or .jfif) are shrunk to
 * at most 1600px and saved as JPG, which the server always takes. Small JPG/PNG/WebP files are
 * left untouched. Throws UnreadableImageError if the browser can't read the picture.
 */
export async function prepareImage(file: File): Promise<File> {
  if (file.size <= KEEP_BYTES && SERVER_TYPES.test(file.name)) return file;
  const { image, width, height } = await decode(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new UnreadableImageError("no canvas");
  // white behind transparent PNGs, which JPG can't keep
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, "image/jpeg", 0.85);
  });
  if (!blob) throw new UnreadableImageError("could not encode");
  const base = file.name.replace(/\.[^.]*$/, "") || "photo";
  return new File([blob], `${base}.jpg`, { type: "image/jpeg" });
}
