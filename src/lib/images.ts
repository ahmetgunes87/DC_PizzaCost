import { api } from './api';

const MAX_SIDE = 1600;

/** Seçilen fotoğrafı tarayıcıda küçültür (en uzun kenar 1600 px, JPEG) ve sunucuya yükler; görsel adresini döner. */
export async function uploadPhoto(file: File): Promise<string> {
  if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(file.type) && !/\.(jpe?g|png|webp)$/i.test(file.name)) throw new Error('Yalnızca fotoğraf (JPG, PNG, WEBP) yüklenebilir');
  const bmp = await loadImage(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bmp, 0, 0, w, h);
  const blob: Blob = await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Görsel işlenemedi'))), 'image/jpeg', 0.85));
  const data = await blobToBase64(blob);
  return (await api.uploadImage({ mimeType: 'image/jpeg', data, width: w, height: h })).url;
}

async function loadImage(file: File): Promise<CanvasImageSource & { width: number; height: number }> {
  if ('createImageBitmap' in window) {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions); } catch { /* eski tarayıcı: <img> ile dene */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('Fotoğraf açılamadı')); img.src = url; });
    return img;
  } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}

function blobToBase64(b: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(',')[1] ?? '');
    r.onerror = () => rej(new Error('Dosya okunamadı'));
    r.readAsDataURL(b);
  });
}

export const emptyCard = () => ({ steps: [], prepMinutes: null, cookMinutes: null, serviceNote: '', description: '' });
