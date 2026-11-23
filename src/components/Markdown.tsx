import { Fragment, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

/**
 * Asistan yanıtları için küçük ve güvenli markdown: başlık, kalın, italik, madde/numaralı liste, satır içi kod ve
 * yalnızca uygulama içi bağlantılar (#/...). HTML asla yorumlanmaz.
 */
function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\[([^\]]+)\]\((#\/[^)\s]*)\))|(\*\*([^*]+)\*\*)|(`([^`]+)`)|(\*([^*]+)\*)/g;
  let last = 0, m: RegExpExecArray | null, k = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1]) out.push(<Link key={`${key}-${k++}`} to={m[3].slice(1)} className="font-medium text-brand-700 underline decoration-brand-300 underline-offset-2 hover:decoration-brand-700 dark:text-brand-300">{m[2]}</Link>);
    else if (m[4]) out.push(<b key={`${key}-${k++}`}>{m[5]}</b>);
    else if (m[6]) out.push(<code key={`${key}-${k++}`} className="rounded bg-slate-100 px-1 text-[0.9em] dark:bg-slate-800">{m[7]}</code>);
    else if (m[8]) out.push(<i key={`${key}-${k++}`}>{m[9]}</i>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r/g, '').split('\n');
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    const L = list.ordered ? 'ol' : 'ul';
    blocks.push(<L key={`l${blocks.length}`} className={list.ordered ? 'my-1.5 list-decimal space-y-0.5 pl-5' : 'my-1.5 list-disc space-y-0.5 pl-5'}>{list.items.map((t, i) => <li key={i}>{inline(t, `li${blocks.length}-${i}`)}</li>)}</L>);
    list = null;
  };
  lines.forEach((raw, i) => {
    const line = raw.trimEnd();
    const ul = /^\s*[-*•]\s+(.*)$/.exec(line), ol = /^\s*\d+[.)]\s+(.*)$/.exec(line), h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (ul || ol) {
      const ordered = !!ol;
      if (!list || list.ordered !== ordered) { flush(); list = { ordered, items: [] }; }
      list.items.push((ul ?? ol)![1]);
      return;
    }
    flush();
    if (!line.trim()) return;
    if (h) blocks.push(<p key={`h${i}`} className="mb-1 mt-3 font-semibold first:mt-0">{inline(h[2], `h${i}`)}</p>);
    else if (/^\|.*\|$/.test(line)) {
      // basit tablo satırı: hücreleri aralıklı göster (ayırıcı satır atlanır)
      if (/^\|[\s:|-]+\|$/.test(line)) return;
      blocks.push(<p key={`t${i}`} className="grid auto-cols-fr grid-flow-col gap-3 border-b border-slate-100 py-0.5 text-[0.95em] tabular-nums dark:border-slate-800">{line.slice(1, -1).split('|').map((c, j) => <span key={j}>{inline(c.trim(), `t${i}-${j}`)}</span>)}</p>);
    } else blocks.push(<p key={`p${i}`} className="my-1">{inline(line, `p${i}`)}</p>);
  });
  flush();
  return <Fragment>{blocks}</Fragment>;
}
