import { useEffect, useState } from 'react';
import { Mail, Send } from 'lucide-react';
import { api, type MailSettings } from '../lib/api';
import { Badge, Button, Card, Field, Input, NumInput, Select, useToast } from './ui';

const PRESETS: { label: string; host: string; port: number; security: MailSettings['security'] }[] = [
  { label: 'Office 365', host: 'smtp.office365.com', port: 587, security: 'starttls' },
  { label: 'Gmail / Google Workspace', host: 'smtp.gmail.com', port: 587, security: 'starttls' },
  { label: 'Yandex', host: 'smtp.yandex.com', port: 465, security: 'ssl' },
  { label: 'GoDaddy (Plesk)', host: 'smtpout.secureserver.net', port: 465, security: 'ssl' },
];

/** Alarm ve bildirim e-postalarının gönderileceği SMTP hesabı (yalnızca yönetici görür ve değiştirir) */
export function MailSettingsCard() {
  const toast = useToast();
  const [s, setS] = useState<MailSettings | null>(null);
  const [password, setPassword] = useState('');
  const [clearPassword, setClearPassword] = useState(false);
  const [testTo, setTestTo] = useState('');
  const [busy, setBusy] = useState<'' | 'save' | 'test'>('');
  const [error, setError] = useState('');

  useEffect(() => { api.mailSettings().then(setS).catch((e) => setError((e as Error).message)); }, []);
  if (error) return <Card title="E-posta gönderimi"><p className="text-sm text-rose-600">{error}</p></Card>;
  if (!s) return <Card title="E-posta gönderimi"><p className="text-sm text-slate-500">Yükleniyor…</p></Card>;
  const up = (p: Partial<MailSettings>) => setS({ ...s, ...p });

  const save = async () => {
    setBusy('save');
    try {
      const { passwordSet: _p, source: _s, envHost: _e, ...rest } = s;
      const next = await api.saveMailSettings({ ...rest, ...(password ? { password } : clearPassword ? { password: '' } : {}) });
      setS(next); setPassword(''); setClearPassword(false);
      toast(next.source === 'settings' ? 'E-posta ayarları kaydedildi' : 'Kaydedildi; SMTP sunucusu boş olduğu için ' + (next.source === 'env' ? 'sunucu ortam değişkenleri kullanılıyor' : 'e-posta kapalı'));
    } catch (e) { toast((e as Error).message, 'err'); } finally { setBusy(''); }
  };
  const test = async () => {
    setBusy('test');
    try { await api.testMailSettings(testTo.trim()); toast(`Deneme e-postası gönderildi: ${testTo.trim()}`); } catch (e) { toast((e as Error).message, 'err'); } finally { setBusy(''); }
  };

  return (
    <Card title="E-posta gönderimi" actions={
      s.source === 'settings' ? <Badge tone="green">Etkin</Badge> : s.source === 'env' ? <Badge tone="blue">Sunucu ayarı ({s.envHost})</Badge> : <Badge tone="slate">Kapalı</Badge>
    }>
      <p className="mb-3 text-sm text-slate-500">
        Alarm ve bildirim e-postaları bu hesaptan gönderilir. Kimin hangi uyarıları alacağını herkes zil → tercihler'den seçer.
        Yalnızca yöneticiler görür ve değiştirir; şifre şifrelenerek saklanır ve ekrana geri gelmez.
      </p>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
        <span className="text-slate-500">Hazır ayar:</span>
        {PRESETS.map((p) => (
          <button key={p.label} type="button" className="rounded-md border border-slate-200 px-2 py-1 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
            onClick={() => up({ host: p.host, port: p.port, security: p.security })}>{p.label}</button>
        ))}
      </div>
      <div className="grid gap-4 sm:grid-cols-[1fr_110px_170px]">
        <Field label="SMTP sunucusu" hint="Boş bırakılırsa sunucudaki ortam değişkenleri (SMTP_*) kullanılır"><Input value={s.host} placeholder="smtp.sirketiniz.com" onChange={(e) => up({ host: e.target.value })} /></Field>
        <Field label="Port"><NumInput value={s.port} onChange={(v) => up({ port: v ?? 587 })} /></Field>
        <Field label="Güvenlik">
          <Select value={s.security} onChange={(e) => up({ security: e.target.value as MailSettings['security'] })}>
            <option value="auto">Otomatik</option>
            <option value="starttls">STARTTLS (587)</option>
            <option value="ssl">SSL/TLS (465)</option>
            <option value="none">Şifresiz (önerilmez)</option>
          </Select>
        </Field>
        <Field label="Kullanıcı adı"><Input value={s.username} autoComplete="off" placeholder="maliyet@sirketiniz.com" onChange={(e) => up({ username: e.target.value })} /></Field>
        <Field label="Şifre" className="sm:col-span-2" hint={s.passwordSet && !clearPassword ? <>Kayıtlı şifre var; değiştirmek için yenisini yazın. <button type="button" className="underline" onClick={() => { setClearPassword(true); setPassword(''); }}>Şifreyi sil</button></> : clearPassword ? 'Kaydedince şifre silinecek' : undefined}>
          <Input type="password" value={password} autoComplete="new-password" placeholder={s.passwordSet && !clearPassword ? '••••••••' : ''} onChange={(e) => { setPassword(e.target.value); setClearPassword(false); }} />
        </Field>
        <Field label="Gönderen" hint="Boşsa kullanıcı adı"><Input value={s.from} placeholder="Maliyet <maliyet@sirketiniz.com>" onChange={(e) => up({ from: e.target.value })} /></Field>
        <Field label="Uygulama adresi" className="sm:col-span-2" hint="E-postadaki bağlantılar bu adresle açılır"><Input value={s.appUrl} placeholder="https://maliyet.sirketiniz.com" onChange={(e) => up({ appUrl: e.target.value })} /></Field>
      </div>
      <div className="mt-4 flex flex-wrap items-end justify-between gap-3 border-t border-slate-100 pt-3 dark:border-slate-800">
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Deneme alıcısı"><Input className="w-64" type="email" value={testTo} placeholder="siz@sirketiniz.com" onChange={(e) => setTestTo(e.target.value)} /></Field>
          <Button icon={<Send className="h-4 w-4" />} disabled={!testTo.trim() || busy !== '' || s.source === 'none'} onClick={test}
            title="Kaydedilmiş ayarlarla gönderir">{busy === 'test' ? 'Gönderiliyor…' : 'Deneme gönder'}</Button>
        </div>
        <Button variant="primary" icon={<Mail className="h-4 w-4" />} disabled={busy !== ''} onClick={save}>{busy === 'save' ? 'Kaydediliyor…' : 'E-posta ayarlarını kaydet'}</Button>
      </div>
    </Card>
  );
}
