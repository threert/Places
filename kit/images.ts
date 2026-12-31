import sharp from "sharp";
export async function atlasLayer(data: Uint8Array, size: number, input?: number, flip = false, brightness = 1) {
  let image = input ? sharp(data, { raw: { width: input, height: input, channels: 4 } }) : sharp(data);
  if (flip) image = image.flip();
  const bytes = await image
    .resize(size, size, { fit: "fill" })
    .removeAlpha()
    .toColourspace("srgb")
    .ensureAlpha()
    .raw()
    .toBuffer();
  if (bytes.length !== size * size * 4) throw Error("Unexpected image");
  if (brightness !== 1)
    for (let i = 0; i < bytes.length; i += 4)
      for (let j = 0; j < 3; j++) bytes[i + j] = Math.min(255, Math.round(bytes[i + j] * brightness));
  for (let i = 3; i < bytes.length; i += 4) bytes[i] = 255;
  return bytes;
}
