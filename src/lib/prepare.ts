/**
 * Fit a photo to the one shape the whole carousel will use.
 *
 * Mirrors crew-portal's resources/js/utils/prepareTripPhoto.js, and has to
 * stay in step with it: a photo added here sits in the same carousel as
 * photos the crew uploaded, and Instagram gives every item the aspect ratio
 * of the first one and centre-crops the rest. A photo of a different shape
 * would either be cropped itself or force the crop onto all the others.
 *
 * 4:5 is the tallest ratio Instagram accepts. Every photo keeps its full
 * width: landscape and square ones sit on black bars, and a portrait taller
 * than 4:5 gives up a little top and bottom, trimmed from the centre where we
 * can predict it rather than wherever Instagram would have cut.
 */
const WIDTH = 1080;
const HEIGHT = 1350;
const QUALITY = 0.95;
const BAR = '#000000';

export async function prepare(file: File): Promise<File> {
  if (!file.type.startsWith('image/')) return file;

  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return file; // Unsupported format: send the original untouched.

  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;

  const ctx = canvas.getContext('2d');
  if (!ctx) return file;

  ctx.fillStyle = BAR;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  // Width always fills; height is letterboxed or centre-trimmed. Fitting by
  // width rather than by the smaller dimension is the whole point - a
  // landscape shot keeps its sides instead of losing them to a crop.
  const scale = WIDTH / bitmap.width;
  const drawn = bitmap.height * scale;
  ctx.drawImage(bitmap, 0, (HEIGHT - drawn) / 2, WIDTH, drawn);
  bitmap.close();

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', QUALITY),
  );
  if (!blob) return file;

  const base = file.name.replace(/\.[^.]+$/, '') || 'foto';
  return new File([blob], `${base}.jpg`, { type: 'image/jpeg' });
}
