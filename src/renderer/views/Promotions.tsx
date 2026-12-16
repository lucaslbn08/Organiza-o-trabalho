import { useMemo, useState } from 'react';
import { Plus, Search, MoreVertical, Upload, RefreshCw, ExternalLink, BadgePercent } from 'lucide-react';
import type { Promotion, PromotionInput, PromotionStatus, PromotionKind, PromoAccount } from '../../shared/types';
import { PROMO_STATUS_LABEL, PROMO_KIND_LABEL, PROMO_ACCOUNTS } from '../../shared/types';
import { api, useQuery } from '../lib/api';
import { useUi } from '../lib/ui';

const MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const MES_LONGO = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const thisYear = new Date().getFullYear();
/** "De 16 de novembro a 16 de dezembro" — o ano só aparece quando não é o atual ou muda no período. */
export function rangeLabel(s: string, e: string): string {
  const [sy, sm, sd] = s.split('-').map(Number); const [ey, em, ed] = e.split('-').map(Number);
  const y = (yy: number) => (sy !== ey || yy !== thisYear ? ` de ${yy}` : '');
  if (sy === ey && sm === em) return `De ${sd} a ${ed} de ${MES_LONGO[em - 1]}${y(ey)}`;
  return `De ${sd} de ${MES_LONGO[sm - 1]}${y(sy)} a ${ed} de ${MES_LONGO[em - 1]}${y(ey)}`;
}
const shortDate = (d: string) => { const [y, m, dd] = d.split('-').map(Number); return `${dd} ${MES[m - 1]}${y !== thisYear ? ' ' + y : ''}`; };
export function daysText(p: Promotion): string {
  if (p.status === 'cancelada') return 'Cancelada';
  if (p.status === 'planejada') { const d = Math.round((new Date(p.start_date + 'T12:00').getTime() - new Date(new Date().toDateString()).getTime() - 12 * 36e5) / 864e5); return d <= 1 ? 'Começa amanhã' : `Começa em ${d} dias`; }
  if (p.days_left < 0) return p.days_left === -1 ? 'Terminou ontem' : `Terminou há ${-p.days_left} dias`;
  if (p.days_left === 0) return 'Termina hoje';
  if (p.days_left === 1) return 'Termina amanhã';
  return `Termina em ${p.days_left} dias`;
}
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const addDays = (iso: string, n: number) => { const d = new Date(iso + 'T12:00'); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const diff = (a: string, b: string) => Math.round((new Date(b + 'T12:00').getTime() - new Date(a + 'T12:00').getTime()) / 864e5);
const STATUSES: PromotionStatus[] = ['vencendo', 'ativa', 'planejada', 'encerrada', 'cancelada'];

export function PromotionsView({ focusId }: { focusId?: number }) {
  const ui = useUi();
  const [account, setAccountState] = useState<PromoAccount | 'all'>(() => { try { return (localStorage.getItem('promoAccount') as PromoAccount | 'all') || 'PDM'; } catch { return 'PDM'; } });
  const setAccount = (a: PromoAccount | 'all') => { setAccountState(a); try { localStorage.setItem('promoAccount', a); } catch { /* opcional */ } };
  const [origin, setOrigin] = useState<'seller' | 'ml' | 'all'>('all');
  const [statuses, setStatuses] = useState<PromotionStatus[]>([]);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<'end' | 'start' | 'name'>('end');
  const [editing, setEditing] = useState<Promotion | 'new' | null>(null);
  const [renewing, setRenewing] = useState<Promotion | null>(null);
  const [importing, setImporting] = useState(false);
  const { data: everything = [] } = useQuery(() => api().promotions.list({ search: search || undefined }), [search]);
  const all = everything.filter((p) => account === 'all' || p.account === account);
  const accCount = (a: PromoAccount) => everything.filter((p) => p.account === a).length;
  const accAlert = (a: PromoAccount) => everything.filter((p) => p.account === a && p.status === 'vencendo' && !p.renewed_by).length;
  const { data: settings } = useQuery(() => api().settings.get());
  const byOrigin = all.filter((p) => origin === 'all' || p.origin === origin);
  const shown = useMemo(() => {
    const l = byOrigin.filter((p) => !statuses.length || statuses.includes(p.status));
    const cmp: Record<string, (a: Promotion, b: Promotion) => number> = {
      end: (a, b) => a.end_date.localeCompare(b.end_date) || a.name.localeCompare(b.name),
      start: (a, b) => b.start_date.localeCompare(a.start_date) || a.name.localeCompare(b.name),
      name: (a, b) => a.name.localeCompare(b.name, 'pt-BR'),
    };
    // encerradas e canceladas vão para o fim quando ordenado por término
    return [...l].sort((a, b) => (sort === 'end' ? Number(['encerrada', 'cancelada'].includes(a.status)) - Number(['encerrada', 'cancelada'].includes(b.status)) : 0) || cmp[sort](a, b));
  }, [byOrigin, statuses, sort]);
  const count = (s: PromotionStatus) => byOrigin.filter((p) => p.status === s).length;
  const toggle = (s: PromotionStatus) => setStatuses((x) => (x.includes(s) ? x.filter((y) => y !== s) : [...x, s]));

  const menu = (p: Promotion) => [
    { label: 'Editar', onClick: () => setEditing(p) },
    { label: p.renewed_by ? 'Renovar novamente…' : 'Renovar…', onClick: () => setRenewing(p) },
    { label: 'Duplicar', onClick: () => ui.run(api().promotions.duplicate(p.id), 'Promoção duplicada') },
    ...(p.url ? [{ label: 'Abrir no Mercado Livre', onClick: () => ui.run(window.openExternal(p.url)) }] : []),
    { label: 'Copiar nome', onClick: () => { void navigator.clipboard.writeText(p.name).then(() => ui.toast('Nome copiado.')); } },
    { label: p.cancelled ? 'Reativar' : 'Marcar como cancelada', onClick: () => ui.run(api().promotions.update(p.id, { cancelled: !p.cancelled })) },
    { label: 'Enviar para a lixeira', danger: true, onClick: async () => { if (await ui.confirm(`Enviar a promoção "${p.name}" para a lixeira?`, true)) ui.run(api().promotions.remove(p.id), 'Promoção enviada para a lixeira'); } },
  ];

  return (
    <div className="view wide promos">
      <header className="view-h"><h2>Promoções ML</h2><span className="grow" />
        <button className="btn" onClick={() => setImporting(true)}><Upload size={16} /> Importar lista</button>
        <button className="btn primary" onClick={() => setEditing('new')}><Plus size={16} /> Nova promoção</button>
      </header>
      <div className="promo-accounts" role="tablist">
        {PROMO_ACCOUNTS.map((a) => (
          <button key={a} role="tab" aria-selected={account === a} className={`promo-acc ${account === a ? 'on' : ''}`} onClick={() => setAccount(a)}>
            <strong>{a}</strong><span>{accCount(a)} promoções</span>{accAlert(a) > 0 && <em title="Vencendo sem renovação">{accAlert(a)} vencendo</em>}
          </button>
        ))}
        <button role="tab" aria-selected={account === 'all'} className={`promo-acc all ${account === 'all' ? 'on' : ''}`} onClick={() => setAccount('all')}><strong>Todas</strong><span>{everything.length} promoções</span></button>
      </div>
      <p className="muted promo-sub">Controle manual das promoções da Central de promoções do Mercado Livre. O Workspace não acessa o Mercado Livre: você lança e acompanha aqui; alertas avisam {settings?.promoAlertDays ?? 3} dia(s) antes de vencer.</p>
      <div className="promo-stats">
        {STATUSES.map((s) => (
          <button key={s} className={`promo-stat ps-${s} ${statuses.includes(s) ? 'on' : ''}`} onClick={() => toggle(s)}>
            <strong>{count(s)}</strong><span>{PROMO_STATUS_LABEL[s]}{s === 'vencendo' ? ` (≤ ${settings?.promoAlertDays ?? 3} dias)` : ''}</span>
          </button>
        ))}
      </div>
      <div className="toolbar">
        <div className="search"><Search size={14} /><input placeholder="Pesquisar nome, anúncio/SKU ou observação…" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <div className="seg">
          <button className={origin === 'all' ? 'on' : ''} onClick={() => setOrigin('all')}>Todas ({all.length})</button>
          <button className={origin === 'seller' ? 'on' : ''} onClick={() => setOrigin('seller')}>Criadas por você ({all.filter((p) => p.origin === 'seller').length})</button>
          <button className={origin === 'ml' ? 'on' : ''} onClick={() => setOrigin('ml')}>Criadas pelo Mercado Livre ({all.filter((p) => p.origin === 'ml').length})</button>
        </div>
        <select value={sort} onChange={(e) => setSort(e.target.value as 'end')} aria-label="Ordenar">
          <option value="end">Término mais próximo</option><option value="start">Início mais recente</option><option value="name">Nome</option>
        </select>
      </div>
      {statuses.length > 0 && <div className="chips"><small className="muted">Filtrando: {statuses.map((s) => PROMO_STATUS_LABEL[s]).join(', ')}</small><button className="link" onClick={() => setStatuses([])}>limpar</button></div>}
      {shown.length === 0 ? <div className="empty">{all.length ? 'Nenhuma promoção com esses filtros.' : 'Nenhuma promoção cadastrada.'} <button className="link" onClick={() => setEditing('new')}>Lançar promoção</button></div> : (
        <div className="promo-grid">
          {shown.map((p) => (
            <div key={p.id} className={`promo-card ps-${p.status} ${focusId === p.id ? 'focus' : ''}`} onClick={() => setEditing(p)} onContextMenu={(e) => ui.menu(e, menu(p))}>
              <div className="row promo-top">
                <span className="promo-range">{rangeLabel(p.start_date, p.end_date)}</span>
                <button className="icon ghost" title="Ações" onClick={(e) => { e.stopPropagation(); ui.menu(e, menu(p)); }}><MoreVertical size={16} /></button>
              </div>
              <strong className="promo-name">{account === 'all' && <span className={`acc-tag acc-${p.account}`}>{p.account}</span>}{p.name}</strong>
              <div className="row promo-meta">
                <span className={`promo-badge ps-${p.status}`}>{PROMO_STATUS_LABEL[p.status]}</span>
                <small>{daysText(p)}</small>
                {p.discount != null && <small className="promo-disc"><BadgePercent size={12} /> {p.discount_unit === 'pct' ? `${p.discount.toLocaleString('pt-BR')}%` : p.discount.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</small>}
                {p.origin === 'ml' && <small className="muted">Mercado Livre</small>}
                {p.renewed_by && <small className="ok-text"><RefreshCw size={11} /> renovada</small>}
              </div>
              {(p.status === 'vencendo' || p.status === 'encerrada') && !p.renewed_by && !p.cancelled && (
                <button className="btn promo-renew" onClick={(e) => { e.stopPropagation(); setRenewing(p); }}><RefreshCw size={13} /> Renovar</button>
              )}
            </div>
          ))}
        </div>
      )}
      {editing && <PromoEditor defaultAccount={account === 'all' ? 'PDM' : account} promo={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onRenew={(p) => { setEditing(null); setRenewing(p); }} />}
      {renewing && <RenewModal promo={renewing} onClose={() => setRenewing(null)} />}
      {importing && <ImportModal defaultAccount={account === 'all' ? 'PDM' : account} onClose={() => setImporting(false)} />}
    </div>
  );
}

function PromoEditor({ promo, onClose, onRenew, defaultAccount }: { promo: Promotion | null; onClose: () => void; onRenew: (p: Promotion) => void; defaultAccount: PromoAccount }) {
  const ui = useUi();
  const t = today();
  const [f, setF] = useState<PromotionInput>(() => promo ? {
    account: promo.account, name: promo.name, origin: promo.origin, kind: promo.kind, discount: promo.discount, discount_unit: promo.discount_unit, start_date: promo.start_date,
    end_date: promo.end_date, items: promo.items, url: promo.url, notes: promo.notes, project_id: promo.project_id,
  } : { account: defaultAccount, name: '', origin: 'seller', kind: 'desconto', discount: null, discount_unit: 'pct', start_date: t, end_date: addDays(t, 30), items: '', url: '', notes: '', project_id: null });
  const { data: projects = [] } = useQuery(() => api().projects.list());
  const set = (p: Partial<PromotionInput>) => setF((x) => ({ ...x, ...p }));
  const days = diff(f.start_date, f.end_date) + 1;
  const save = async () => {
    if (!f.name.trim()) { ui.toast('Informe o nome da promoção.', 'error'); return; }
    const r = await ui.run(promo ? api().promotions.update(promo.id, f) : api().promotions.create(f), promo ? 'Promoção salva' : 'Promoção cadastrada');
    if (r) onClose();
  };
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()} onKeyDown={(e) => { if (e.key === 'Escape') onClose(); if (e.key === 'Enter' && e.ctrlKey) void save(); }}>
      <div className="modal promo-modal">
        <h3>{promo ? 'Editar promoção' : 'Nova promoção'}</h3>
        <div className="row">Conta <div className="seg">{PROMO_ACCOUNTS.map((a) => <button key={a} className={f.account === a ? 'on' : ''} onClick={() => set({ account: a })}>{a}</button>)}</div></div>
        <label>Nome (como aparece no Mercado Livre)<input autoFocus value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="Ex.: SFH1GE-17 ou SNOW POP TODOS" /></label>
        <div className="grid2">
          <label>Início<input type="date" value={f.start_date} onChange={(e) => e.target.value && set({ start_date: e.target.value, ...(e.target.value > f.end_date ? { end_date: e.target.value } : {}) })} /></label>
          <label>Fim<input type="date" value={f.end_date} min={f.start_date} onChange={(e) => e.target.value && set({ end_date: e.target.value })} /></label>
        </div>
        <div className="row promo-dur"><small className="muted">{days > 0 ? `${days} dia(s)` : 'Datas inválidas'}</small>
          {[7, 15, 30].map((n) => <button key={n} className="chip" onClick={() => set({ end_date: addDays(f.start_date, n - 1) })}>{n} dias</button>)}</div>
        <div className="grid2">
          <label>Criada por<select value={f.origin} onChange={(e) => set({ origin: e.target.value as 'seller' })}><option value="seller">Você</option><option value="ml">Mercado Livre</option></select></label>
          <label>Tipo<select value={f.kind} onChange={(e) => set({ kind: e.target.value as PromotionKind })}>{Object.entries(PROMO_KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label>Desconto (opcional)<span className="row nowrap">
            <input type="number" min={0} step="0.01" value={f.discount ?? ''} onChange={(e) => set({ discount: e.target.value === '' ? null : Number(e.target.value) })} />
            <select value={f.discount_unit} onChange={(e) => set({ discount_unit: e.target.value as 'pct' })}><option value="pct">%</option><option value="brl">R$</option></select></span></label>
          <label>Projeto<select value={f.project_id ?? ''} onChange={(e) => set({ project_id: e.target.value ? Number(e.target.value) : null })}><option value="">Nenhum</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        </div>
        <label>Anúncios / SKUs incluídos (um por linha)<textarea rows={3} value={f.items} onChange={(e) => set({ items: e.target.value })} placeholder={'MLB1234567890\nSFH1GE-17'} /></label>
        <label>Link da promoção no Mercado Livre (opcional)<input value={f.url} onChange={(e) => set({ url: e.target.value })} placeholder="https://www.mercadolivre.com.br/…" /></label>
        <label>Observações<textarea rows={2} value={f.notes} onChange={(e) => set({ notes: e.target.value })} /></label>
        <div className="row end">
          {promo && <button className="btn danger" onClick={async () => { if (await ui.confirm(`Enviar "${promo.name}" para a lixeira?`, true)) { await ui.run(api().promotions.remove(promo.id)); onClose(); } }}>Excluir</button>}
          {promo && <button className="btn" onClick={() => onRenew(promo)}><RefreshCw size={14} /> Renovar</button>}
          {promo?.url && <button className="btn" onClick={() => ui.run(window.openExternal(promo.url))}><ExternalLink size={14} /> Abrir no ML</button>}
          <span className="grow" />
          <button className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primary" onClick={save}>Salvar</button>
        </div>
      </div>
    </div>
  );
}

function RenewModal({ promo, onClose }: { promo: Promotion; onClose: () => void }) {
  const ui = useUi();
  const t = today();
  const dur = diff(promo.start_date, promo.end_date);
  const [start, setStart] = useState(promo.end_date >= t ? addDays(promo.end_date, 1) : t);
  const [end, setEnd] = useState(addDays(promo.end_date >= t ? addDays(promo.end_date, 1) : t, dur));
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="modal small">
        <h3>Renovar promoção</h3>
        <p><strong>{promo.account} · {promo.name}</strong><br /><small className="muted">Atual: {rangeLabel(promo.start_date, promo.end_date)}</small></p>
        <div className="grid2">
          <label>Novo início<input type="date" value={start} onChange={(e) => { if (!e.target.value) return; setStart(e.target.value); setEnd(addDays(e.target.value, dur)); }} /></label>
          <label>Novo fim<input type="date" value={end} min={start} onChange={(e) => e.target.value && setEnd(e.target.value)} /></label>
        </div>
        <small className="muted">Cria uma nova promoção com os mesmos dados ({diff(start, end) + 1} dias). Lembre-se de criá-la também na Central de promoções do Mercado Livre.</small>
        <div className="row end"><button className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primary" onClick={async () => { if (await ui.run(api().promotions.renew(promo.id, { start_date: start, end_date: end }), `Renovada: ${shortDate(start)} a ${shortDate(end)}`)) onClose(); }}>Renovar</button></div>
      </div>
    </div>
  );
}

function ImportModal({ onClose, defaultAccount }: { onClose: () => void; defaultAccount: PromoAccount }) {
  const [account, setAccount] = useState<PromoAccount>(defaultAccount);
  const ui = useUi();
  const [text, setText] = useState('');
  const [origin, setOrigin] = useState<'seller' | 'ml'>('seller');
  const [result, setResult] = useState<{ created: number; skipped: string[]; errors: string[] } | null>(null);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="modal promo-modal">
        <h3>Importar lista de promoções</h3>
        <small className="muted">Cole várias promoções de uma vez. Aceita linhas copiadas do Excel (Nome, Início, Fim, Desconto), texto com “;”
          (ex.: <code>KIT A; 20/12/2026; 19/01/2027; 10%</code>) ou o texto copiado da Central de promoções (linha “DE 16 DE NOVEMBRO A 16 DE DEZEMBRO” seguida do nome).
          Promoções já cadastradas (mesmo nome e início) são ignoradas.</small>
        <textarea rows={10} value={text} onChange={(e) => setText(e.target.value)} placeholder={'SFH1GE-17; 17/11/2026; 17/12/2026\nou\nDE 17 DE NOVIEMBRE A 17 DE DICIEMBRE\nSFH1GE-17'} autoFocus />
        <div className="row">Conta <div className="seg">{PROMO_ACCOUNTS.map((a) => <button key={a} className={account === a ? 'on' : ''} onClick={() => setAccount(a)}>{a}</button>)}</div></div>
        <label className="row">Criadas por <select value={origin} onChange={(e) => setOrigin(e.target.value as 'seller')}><option value="seller">Você</option><option value="ml">Mercado Livre</option></select></label>
        {result && <div className={`card report ${result.errors.length ? 'bad' : 'ok'}`}>
          <strong>{result.created} promoção(ões) cadastrada(s).</strong>
          {result.skipped.length > 0 && <small className="muted">Já existiam: {result.skipped.join(', ')}</small>}
          {result.errors.map((e) => <small key={e} className="danger-text">• {e}</small>)}
        </div>}
        <div className="row end"><button className="btn" onClick={onClose}>Fechar</button>
          <button className="btn primary" disabled={!text.trim()} onClick={async () => { const r = await ui.run(api().promotions.importText(text, origin, account)); if (r) { setResult(r); if (!r.errors.length) setText(''); } }}>Importar</button></div>
      </div>
    </div>
  );
}
