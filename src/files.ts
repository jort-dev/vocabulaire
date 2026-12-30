const asDataUrl = (file: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error("This file can't be read."));
    reader.readAsDataURL(file);
  });

// Shrinks a photo before it's uploaded
export async function readPicture(file: File, size = 1600): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('Choose a picture.');
  if (file.type === 'image/svg+xml' || file.type === 'image/gif') return asDataUrl(file);
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, size / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    const context = canvas.getContext('2d')!;
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL(['image/png', 'image/webp'].includes(file.type) ? 'image/png' : 'image/jpeg', 0.9);
  } catch {
    return asDataUrl(file); // the server may know this kind of picture
  } finally {
    URL.revokeObjectURL(url);
  }
}

// A dropped file, or a picture dragged from another website
export async function droppedPicture(data: DataTransfer): Promise<string> {
  const html = data.getData('text/html');
  const link = (data.getData('text/uri-list') || data.getData('text/plain')).trim();
  if (data.files.length) return readPicture(data.files[0]);
  const source = html && new DOMParser().parseFromString(html, 'text/html').querySelector('img')?.src;
  const url = source || link;
  if (/^(https?:\/\/|data:image\/)/.test(url)) return url;
  throw new Error('This is not a picture.');
}

// The first column. Separated by a comma, semicolon or tab.
export function parseCsv(text: string): string[] {
  return text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => {
      const quoted = line.trim().match(/^"((?:[^"]|"")*)"/);
      return (quoted ? quoted[1].replaceAll('""', '"') : line.trim().split(/[,;\t]/)[0]).trim();
    })
    .filter(Boolean);
}

export const toCsv = (words: string[]) =>
  words.map((word) => (/[",;\t\n]/.test(word) ? `"${word.replaceAll('"', '""')}"` : word)).join('\n');
