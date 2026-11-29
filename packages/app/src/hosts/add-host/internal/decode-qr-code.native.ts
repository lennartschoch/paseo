import { AlphaType, ColorType, Skia } from "@shopify/react-native-skia";
import { File } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import jsQR from "jsqr";

const DECODE_WIDTH = 1024;

/**
 * FORK(unified-push): Decodes a QR code from a captured still using Skia + jsqr instead of
 * expo-camera's Google ML Kit barcode scanner so the Android APK contains no ML Kit or GMS code.
 */
export async function decodeQrCode(uri: string): Promise<string | null> {
  const rendered = await ImageManipulator.manipulate(uri)
    .resize({ width: DECODE_WIDTH })
    .renderAsync();
  const saved = await rendered.saveAsync({ format: SaveFormat.JPEG, compress: 0.9 });
  try {
    const bytes = await new File(saved.uri).bytes();
    const image = Skia.Image.MakeImageFromEncoded(Skia.Data.fromBytes(bytes));
    if (!image) return null;
    const width = image.width();
    const height = image.height();
    const pixels = image.readPixels(0, 0, {
      width,
      height,
      colorType: ColorType.RGBA_8888,
      alphaType: AlphaType.Unpremul,
    });
    if (!pixels) return null;
    const found = jsQR(new Uint8ClampedArray(pixels), width, height, {
      inversionAttempts: "attemptBoth",
    });
    return found?.data ?? null;
  } finally {
    try {
      new File(saved.uri).delete();
    } catch {
      // Ignore temp file cleanup failures.
    }
  }
}
