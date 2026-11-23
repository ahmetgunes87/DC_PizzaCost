import { useEffect, useRef, useState } from 'react';
import { Camera, Keyboard } from 'lucide-react';
import { Button, Input, Modal } from './ui';

type Detector = { detect: (src: CanvasImageSource) => Promise<{ rawValue: string }[]> };
const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code'];

/**
 * Telefon kamerasıyla barkod okuma. Tarayıcının BarcodeDetector'ı varsa onu (Android Chrome), yoksa zxing'i (iPhone Safari) kullanır.
 * Kamera izni verilmezse veya HTTPS değilse barkod elle yazılabilir.
 */
export function BarcodeScanner({ open, onClose, onCode, title = 'Barkod okut', keepOpen = false }: {
  open: boolean; onClose: () => void; onCode: (code: string) => void; title?: string; keepOpen?: boolean;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [err, setErr] = useState<string | null>(null);
  const [manual, setManual] = useState('');
  const [last, setLast] = useState<string | null>(null);
  const lastAt = useRef<{ code: string; at: number }>({ code: '', at: 0 });

  useEffect(() => {
    if (!open) return;
    let stop = false;
    let stream: MediaStream | null = null;
    let zxingControls: { stop: () => void } | null = null;
    setErr(null); setLast(null);
    const hit = (code: string) => {
      // aynı barkod 2 sn içinde tekrar okunursa yok say (kamera aynı kareyi tekrar görür)
      const now = Date.now();
      if (lastAt.current.code === code && now - lastAt.current.at < 2000) return;
      lastAt.current = { code, at: now };
      setLast(code);
      navigator.vibrate?.(60);
      onCode(code);
      if (!keepOpen) onClose();
    };
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) { setErr('Bu tarayıcı kameraya erişemiyor (HTTPS gerekir). Barkodu aşağıya yazabilirsiniz.'); return; }
      const BD = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
      try {
        if (BD) {
          stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
          if (stop || !video.current) return;
          video.current.srcObject = stream;
          await video.current.play();
          const det = new BD({ formats: FORMATS });
          const loop = async () => {
            if (stop || !video.current) return;
            try { const r = await det.detect(video.current); if (r[0]?.rawValue) hit(r[0].rawValue.trim()); } catch { /* kare hazır değil */ }
            setTimeout(loop, 200);
          };
          void loop();
        } else {
          const { BrowserMultiFormatReader } = await import('@zxing/browser');
          if (stop || !video.current) return;
          const reader = new BrowserMultiFormatReader();
          zxingControls = await reader.decodeFromConstraints({ video: { facingMode: 'environment' } }, video.current, (res) => { if (res) hit(res.getText().trim()); });
        }
      } catch (e) {
        const msg = (e as Error).name === 'NotAllowedError' ? 'Kamera izni verilmedi. Tarayıcı ayarlarından izin verin veya barkodu aşağıya yazın.' : `Kamera açılamadı: ${(e as Error).message}`;
        setErr(msg);
      }
    })();
    return () => {
      stop = true;
      zxingControls?.stop();
      stream?.getTracks().forEach((t) => t.stop());
      const v = video.current;
      if (v?.srcObject) { (v.srcObject as MediaStream).getTracks().forEach((t) => t.stop()); v.srcObject = null; }
    };
  }, [open, onCode, onClose, keepOpen]);

  return (
    <Modal open={open} onClose={onClose} title={<span className="flex items-center gap-2"><Camera className="h-4 w-4" /> {title}</span>} size="sm">
      {!err && <div className="relative overflow-hidden rounded-lg bg-black">
        <video ref={video} muted playsInline className="aspect-[4/3] w-full object-cover" />
        <div className="pointer-events-none absolute inset-x-8 top-1/2 h-0.5 -translate-y-1/2 bg-rose-500/80" />
      </div>}
      {err && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">{err}</p>}
      {last && <p className="mt-2 text-center text-sm">Okundu: <b className="font-mono">{last}</b></p>}
      <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); const c = manual.trim(); if (c) { onCode(c); setManual(''); if (!keepOpen) onClose(); } }}>
        <Input keepEnabled value={manual} onChange={(e) => setManual(e.target.value)} placeholder="veya barkodu yazın" inputMode="numeric" className="flex-1" />
        <Button keepEnabled type="submit" icon={<Keyboard className="h-4 w-4" />}>Ekle</Button>
      </form>
    </Modal>
  );
}
