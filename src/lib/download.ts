import * as XLSX from 'xlsx';

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** iPhone / iPad (iPadOS kendini Mac olarak tanıtır; dokunmatik ekrandan ayırt edilir) */
function isIOS(): boolean {
  const n = navigator as Navigator & { standalone?: boolean };
  return /iPad|iPhone|iPod/.test(n.userAgent) || (n.platform === 'MacIntel' && n.maxTouchPoints > 1) || n.standalone === true;
}

/**
 * Dosyayı kullanıcıya verir.
 * iOS'ta (özellikle ana ekrana eklenmiş uygulamada) blob bağlantısıyla indirme "WebKitBlobResource" hatası verir;
 * orada paylaşım menüsü açılır ("Dosyalara Kaydet", AirDrop, mesaj …). Diğer tarayıcılarda normal indirme yapılır.
 */
export async function saveFile(blob: Blob, fileName: string): Promise<void> {
  if (isIOS() && typeof File !== 'undefined' && navigator.canShare) {
    const file = new File([blob], fileName, { type: blob.type || 'application/octet-stream' });
    if (navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: fileName });
        return;
      } catch (e) {
        if ((e as DOMException).name === 'AbortError') return; // kullanıcı paylaşımı kapattı
        // paylaşım başarısızsa (ör. izin) normal indirmeyi dene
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
