import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { ChefHat, KeyRound, Loader2, LogIn, RefreshCw, ShieldCheck } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { Button, Field, Input } from './ui';

/** Giriş yapılmadan uygulamanın hiçbir bölümü (ve verisi) yüklenmez */
export default function AuthGate({ children }: { children: ReactNode }) {
  const { status, user, error, refresh } = useAuth();
  useEffect(() => { void refresh(); }, [refresh]);

  if (status === 'loading') return <Center><p className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Yükleniyor…</p></Center>;
  if (status === 'error') return (
    <Center>
      <Shell title="Sunucuya ulaşılamadı">
        <p className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">{error}</p>
        <Button className="mt-4 w-full" variant="primary" icon={<RefreshCw className="h-4 w-4" />} onClick={() => void refresh()}>Tekrar dene</Button>
      </Shell>
    </Center>
  );
  if (status === 'setup') return <SetupScreen />;
  if (status === 'anon' || !user) return <LoginScreen />;
  if (user.mustChangePassword) return <ChangePasswordScreen forced />;
  return <>{children}</>;
}

function Center({ children }: { children: ReactNode }) {
  return <div className="flex min-h-screen items-center justify-center p-4">{children}</div>;
}

function Shell({ title, subtitle, children, icon }: { title: string; subtitle?: ReactNode; children: ReactNode; icon?: ReactNode }) {
  return (
    <div className="w-full max-w-sm">
      <div className="mb-6 flex flex-col items-center text-center">
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-600 text-white">{icon ?? <ChefHat className="h-6 w-6" />}</div>
        <h1 className="text-xl font-bold">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
      </div>
      <div className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800">{children}</div>
    </div>
  );
}

function ErrorText({ children }: { children: ReactNode }) {
  return <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">{children}</p>;
}

function useSubmit(fn: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try { await fn(); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  return { busy, err, onSubmit, setErr };
}

function LoginScreen() {
  const { login, notice } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const { busy, err, onSubmit } = useSubmit(() => login(username, password));
  return (
    <Center>
      <Shell title="Maliyet Yönetimi" subtitle="Devam etmek için giriş yapın">
        <form onSubmit={onSubmit} className="space-y-4">
          {notice && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">{notice}</p>}
          <Field label="Kullanıcı adı"><Input name="username" autoComplete="username" autoFocus value={username} onChange={(e) => setUsername(e.target.value)} required /></Field>
          <Field label="Şifre"><Input name="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
          {err && <ErrorText>{err}</ErrorText>}
          <Button type="submit" variant="primary" className="w-full" disabled={busy} icon={busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogIn className="h-4 w-4" />}>Giriş yap</Button>
          <p className="text-center text-xs text-slate-500">Şifrenizi unuttuysanız yöneticinizden sıfırlamasını isteyin.</p>
        </form>
      </Shell>
    </Center>
  );
}

function SetupScreen() {
  const { setup } = useAuth();
  const [f, setF] = useState({ code: '', username: 'admin', displayName: '', password: '', confirm: '' });
  const { busy, err, onSubmit, setErr } = useSubmit(async () => {
    if (f.password !== f.confirm) { setErr('Şifreler eşleşmiyor'); throw new Error('Şifreler eşleşmiyor'); }
    await setup({ code: f.code, username: f.username, displayName: f.displayName || f.username, password: f.password });
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Center>
      <Shell title="İlk kurulum" icon={<ShieldCheck className="h-6 w-6" />}
        subtitle={<>Yönetici hesabını oluşturun. Kurulum kodu sunucudaki <code className="text-xs">logs/ilk-kurulum-kodu.txt</code> dosyasında.</>}>
        <form onSubmit={onSubmit} className="space-y-3">
          <Field label="Kurulum kodu"><Input value={f.code} onChange={set('code')} autoFocus required className="font-mono uppercase tracking-widest" /></Field>
          <Field label="Kullanıcı adı"><Input value={f.username} onChange={set('username')} autoComplete="username" required /></Field>
          <Field label="Ad soyad"><Input value={f.displayName} onChange={set('displayName')} placeholder="ör. Gökhan Yılmaz" /></Field>
          <Field label="Şifre" hint="En az 8 karakter; harf ve rakam içermeli"><Input type="password" value={f.password} onChange={set('password')} autoComplete="new-password" required /></Field>
          <Field label="Şifre (tekrar)"><Input type="password" value={f.confirm} onChange={set('confirm')} autoComplete="new-password" required /></Field>
          {err && <ErrorText>{err}</ErrorText>}
          <Button type="submit" variant="primary" className="w-full" disabled={busy} icon={busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}>Yönetici hesabını oluştur</Button>
        </form>
      </Shell>
    </Center>
  );
}

/** Geçici şifreyle giren kullanıcı için zorunlu; menüden de açılabilir (forced=false) */
export function ChangePasswordForm({ onDone, forced = false }: { onDone?: () => void; forced?: boolean }) {
  const { changePassword } = useAuth();
  const [f, setF] = useState({ current: '', password: '', confirm: '' });
  const [ok, setOk] = useState(false);
  const { busy, err, onSubmit, setErr } = useSubmit(async () => {
    if (f.password !== f.confirm) { setErr('Yeni şifreler eşleşmiyor'); throw new Error('Yeni şifreler eşleşmiyor'); }
    await changePassword(f.current, f.password);
    setOk(true);
    onDone?.();
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  if (ok && !forced) return <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">Şifreniz değiştirildi. Diğer cihazlardaki oturumlarınız kapatıldı.</p>;
  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <Field label={forced ? 'Geçici şifre' : 'Mevcut şifre'}><Input type="password" value={f.current} onChange={set('current')} autoComplete="current-password" autoFocus required keepEnabled /></Field>
      <Field label="Yeni şifre" hint="En az 8 karakter; harf ve rakam içermeli"><Input type="password" value={f.password} onChange={set('password')} autoComplete="new-password" required keepEnabled /></Field>
      <Field label="Yeni şifre (tekrar)"><Input type="password" value={f.confirm} onChange={set('confirm')} autoComplete="new-password" required keepEnabled /></Field>
      {err && <ErrorText>{err}</ErrorText>}
      <Button type="submit" variant="primary" className="w-full" disabled={busy} keepEnabled icon={busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}>Şifreyi değiştir</Button>
    </form>
  );
}

function ChangePasswordScreen({ forced }: { forced?: boolean }) {
  const { user, logout } = useAuth();
  return (
    <Center>
      <Shell title="Yeni şifre belirleyin" icon={<KeyRound className="h-6 w-6" />}
        subtitle={<>Merhaba {user?.displayName}. Geçici şifrenizi kendi belirleyeceğiniz bir şifreyle değiştirin.</>}>
        <ChangePasswordForm forced={forced} />
        <button className="mt-3 w-full text-center text-xs text-slate-500 hover:underline" onClick={() => void logout()}>Çıkış yap</button>
      </Shell>
    </Center>
  );
}
