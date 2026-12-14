// Profile pictures: cropped square, made small, and checked for nudity on this PC before upload.
import { friendsAvatar } from "./api";

export interface Prediction {
  className: string;
  probability: number;
}

/** Too revealing to upload: clear porn/hentai, or a strong "sexy". */
export function unsafe(preds: Prediction[]): boolean {
  const p = (n: string) => preds.find((x) => x.className === n)?.probability ?? 0;
  return p("Porn") + p("Hentai") >= 0.35 || p("Sexy") >= 0.6;
}

let model: Promise<{ classify: (img: HTMLCanvasElement) => Promise<Prediction[]> }> | null = null;
/** The NSFW model (bundled, ~3.6 MB), loaded the first time a picture is picked. */
function nsfw() {
  model ??= (async () => {
    await import("@tensorflow/tfjs");
    // only the small model: "nsfwjs" itself would bundle every model (~40 MB)
    const [{ load }, { MobileNetV2Model }] = await Promise.all([import("nsfwjs/core"), import("nsfwjs/models/mobilenet_v2")]);
    return load("MobileNetV2", { modelDefinitions: [MobileNetV2Model] }) as unknown as Promise<{ classify: (img: HTMLCanvasElement) => Promise<Prediction[]> }>;
  })();
  return model;
}

/** The picked file as a 256×256 WebP, or an error message key when it can't be used. */
export async function prepareAvatar(file: File): Promise<Uint8Array> {
  if (!file.type.startsWith("image/")) throw new Error("Use a PNG, JPEG or WebP picture");
  const bmp = await createImageBitmap(file);
  const side = Math.min(bmp.width, bmp.height);
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  c.getContext("2d")!.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 256, 256);
  if (unsafe(await (await nsfw()).classify(c))) throw new Error("This picture can't be used. Pick another one.");
  const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/webp", 0.85));
  if (!blob) throw new Error("The picture could not be read");
  return new Uint8Array(await blob.arrayBuffer());
}

const cache = new Map<string, Promise<string | null>>();
/** A person's picture as a data URL (cached per version), or null. */
export function avatarUrl(id: string, version: string): Promise<string | null> {
  const key = `${id}-${version}`;
  if (!cache.has(key)) cache.set(key, friendsAvatar(id, version).catch(() => null));
  return cache.get(key)!;
}
