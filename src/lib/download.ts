import * as XLSX from 'xlsx';

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** iPhone / iPad (iPadOS kendini Mac olarak tanıtır; dokunmatik ekrandan ayırt edilir) */
function isIOS(): boolean {
  const n = navigator as Navigator & { standalone?: boolean };
  return /iPad|iPhone|iPod/.test(n.userAgent) || (n.platform === 'MacIntel' && n.maxTouchPoints > 1) || n.standalone === true;
}

/** Dosyayı sunucuya kısa süreliğine bırakır ve normal indirme bağlantısıyla açar (Content-Disposition: attachment) */
async function serverDownload(blob: Blob, fileName: string): Promise<boolean> {
  try {
    const r = await fetch(`/api/downloads?name=${encodeURIComponent(fileName)}`, {
      method: 'POST', credentials: 'same-origin', headers: { 'X-Costapp': '1', 'Content-Type': blob.type || 'application/octet-stream' }, body: blob,
    });
    if (!r.ok) return false;
    const { url } = (await r.json()) as { url?: string };
    if (!url) return false;
    window.location.assign(url); // ek (attachment) olduğu için sayfa değişmez, indirme başlar
    return true;
  } catch {
    return false;
  }
}

/**
 * Dosyayı kullanıcıya verir.
 * iOS'ta (özellikle ana ekrana eklenmiş uygulamada) blob bağlantısıyla indirme "WebKitBlobResource" hatası verir;
 * orada dosya sunucu üzerinden normal indirme olarak verilir, olmazsa paylaşım menüsü açılır. Diğer tarayıcılarda doğrudan indirilir.
 */
export async function saveFile(blob: Blob, fileName: string): Promise<void> {
  if (isIOS()) {
    if (await serverDownload(blob, fileName)) return;
    if (typeof File !== 'undefined' && navigator.canShare) {
      const file = new File([blob], fileName, { type: blob.type || 'application/octet-stream' });
      if (navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: fileName });
          return;
        } catch (e) {
          if ((e as DOMException).name === 'AbortError') return; // kullanıcı paylaşımı kapattı
        }
      }
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Safari indirmeyi tıklamadan sonra başlatır; adres hemen iptal edilirse dosya okunamaz
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** XLSX.writeFile yerine: iOS'ta da çalışan Excel indirmesi */
export function saveWorkbook(wb: XLSX.WorkBook, fileName: string): Promise<void> {
  const data = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  return saveFile(new Blob([data], { type: XLSX_MIME }), fileName);
}
