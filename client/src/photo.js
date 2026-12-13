// Turn any picked image into a small square JPEG for a profile photo:
// centre-cropped, 320 x 320, about 20-40 KB.
export async function squarePhoto(file, size = 320) {
  if (!file?.type?.startsWith('image/')) throw new Error('Pick a photo (JPG, PNG, …).');
  const bitmap = await createImageBitmap(file).catch(() => null);
  const img = bitmap || await new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("That photo couldn't be opened."));
    el.src = URL.createObjectURL(file);
  });
  const w = img.width, h = img.height, side = Math.min(w, h);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, size, size);
  ctx.drawImage(img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, size, size);
  bitmap?.close?.();
  for (const q of [0.85, 0.7, 0.55]) {
    const url = canvas.toDataURL('image/jpeg', q);
    if (url.length < 150_000) return url;
  }
  return canvas.toDataURL('image/jpeg', 0.4);
}
