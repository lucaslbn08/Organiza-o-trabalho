import type { DB } from '../db/connection';
import type { PromoAccount, Promotion, PromotionInput, PromotionQuery, PromotionStats, PromotionStatus } from '../../shared/types';
import { logHistory } from './history';

const now = () => new Date().toISOString();
export const localToday = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const DAY = 864e5;
const toDate = (iso: string) => new Date(iso + 'T12:00:00');
export const addDays = (iso: string, n: number) => localToday(new Date(toDate(iso).getTime() + n * DAY));
export const daysBetween = (a: string, b: string) => Math.round((toDate(b).getTime() - toDate(a).getTime()) / DAY);

type Row = Omit<Promotion, 'status' | 'days_left' | 'renewed_by'> & { workspace_id: number; deleted_at: string | null; renewed_by: number | null };

/** Situação calculada pelas datas (o Workspace não consulta o Mercado Livre: as promoções são lançadas manualmente). */
export function promoStatus(p: { start_date: string; end_date: string; cancelled: 0 | 1 }, today: string, alertDays: number): PromotionStatus {
  if (p.cancelled) return 'cancelada';
  if (p.start_date > today) return 'planejada';
  if (p.end_date < today) return 'encerrada';
  return daysBetween(today, p.end_date) <= alertDays ? 'vencendo' : 'ativa';
}

const MONTHS: Record<string, number> = {
  jan: 1, janeiro: 1, enero: 1, ene: 1, fev: 2, fevereiro: 2, feb: 2, febrero: 2, mar: 3, marco: 3, março: 3, marzo: 3, abr: 4, abril: 4, mai: 5, maio: 5, may: 5, mayo: 5,
  jun: 6, junho: 6, junio: 6, jul: 7, julho: 7, julio: 7, ago: 8, agosto: 8, set: 9, setembro: 9, sep: 9, septiembre: 9, out: 10, outubro: 10, oct: 10, octubre: 10,
  nov: 11, novembro: 11, noviembre: 11, dez: 12, dezembro: 12, dic: 12, diciembre: 12,
};
/** Aceita 16/11/2026, 16/11, 2026-11-16 ou "16 de novembro (de 2026)". Sem ano: o ano corrente (ou o próximo, para o fim). */
export function parseDate(txt: string, refYear: number): string | null {
  const t = txt.trim().toLowerCase();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (m) return fmt(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/.exec(t);
  if (m) return fmt(m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : refYear, +m[2], +m[1]);
  m = /^(\d{1,2})\s*(?:de\s+)?([a-zçé]+)\.?(?:\s+(?:de\s+)?(\d{4}))?$/.exec(t);
  if (m && MONTHS[m[2]]) return fmt(m[3] ? +m[3] : refYear, MONTHS[m[2]], +m[1]);
  return null;
}
function fmt(y: number, mo: number, d: number): string | null {
  const dt = new Date(y, mo - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d ? localToday(dt) : null;
}

/** "16 de novembro" a "16 de dezembro de 2026", "1" a "31 de dezembro", "5 de dezembro de 2026" a "4 de janeiro"… */
export function parseRange(startTxt: string, endTxt: string, curYear: number): { start: string; end: string } | null {
  const yearOf = (t: string) => { const m = /(?:de\s+)?(\d{4})\s*$/i.exec(t.trim()); return m ? +m[1] : null; };
  const strip = (t: string) => t.trim().replace(/\s+(?:de\s+)?\d{4}\s*$/i, '');
  const ys = yearOf(startTxt), ye = yearOf(endTxt);
  let sTxt = strip(startTxt); const eTxt = strip(endTxt);
  const endNoYear = parseDate(eTxt, 2000); if (!endNoYear) return null;
  if (/^\d{1,2}$/.test(sTxt)) sTxt = `${sTxt}/${endNoYear.slice(5, 7)}`; // "DE 1 A 31 DE DEZEMBRO"
  const startNoYear = parseDate(sTxt, 2000); if (!startNoYear) return null;
  const sMD = startNoYear.slice(5), eMD = endNoYear.slice(5);
  let sy: number, ey: number;
  if (ys && ye) { sy = ys; ey = ye; }
  else if (ys) { sy = ys; ey = eMD < sMD ? ys + 1 : ys; }
  else if (ye) { ey = ye; sy = sMD > eMD ? ye - 1 : ye; }
  else { sy = curYear; ey = eMD < sMD ? curYear + 1 : curYear; }
  const start = parseDate(`${sMD.slice(3)}/${sMD.slice(0, 2)}/${sy}`, sy), end = parseDate(`${eMD.slice(3)}/${eMD.slice(0, 2)}/${ey}`, ey);
  return start && end && end >= start ? { start, end } : null;
}

export class PromotionService {
  constructor(private db: DB, private ws: () => number, private alertDays: () => number) {}

  private hydrate(r: Row, today = localToday()): Promotion {
    const { workspace_id: _w, deleted_at: _d, ...rest } = r;
    return { ...rest, status: promoStatus(r, today, this.alertDays()), days_left: daysBetween(today, r.end_date) };
  }
  private row(id: number, includeDeleted = false): Row {
    const r = this.db.prepare(`SELECT p.*, (SELECT n.id FROM promotions n WHERE n.renewed_from = p.id AND n.deleted_at IS NULL LIMIT 1) AS renewed_by
      FROM promotions p WHERE p.id = ? AND p.workspace_id = ? ${includeDeleted ? '' : 'AND p.deleted_at IS NULL'}`).get(id, this.ws()) as Row | undefined;
    if (!r) throw new Error('Promoção não encontrada.');
    return r;
  }
  get(id: number): Promotion { return this.hydrate(this.row(id)); }

  list(q: PromotionQuery = {}, today = localToday()): Promotion[] {
    const where = ['p.workspace_id = ?', 'p.deleted_at IS NULL']; const args: unknown[] = [this.ws()];
    if (q.origin) { where.push('p.origin = ?'); args.push(q.origin); }
    if (q.account) { where.push('p.account = ?'); args.push(q.account); }
    if (q.project_id) { where.push('p.project_id = ?'); args.push(q.project_id); }
    if (q.search?.trim()) {
      const s = `%${q.search.trim().replace(/[%_\\]/g, (c) => '\\' + c)}%`;
      where.push("(p.name LIKE ? ESCAPE '\\' OR p.items LIKE ? ESCAPE '\\' OR p.notes LIKE ? ESCAPE '\\')"); args.push(s, s, s);
    }
    const rows = this.db.prepare(`SELECT p.*, (SELECT n.id FROM promotions n WHERE n.renewed_from = p.id AND n.deleted_at IS NULL LIMIT 1) AS renewed_by
      FROM promotions p WHERE ${where.join(' AND ')} ORDER BY p.end_date, p.start_date, p.name COLLATE NOCASE`).all(...args) as Row[];
    const out = rows.map((r) => this.hydrate(r, today));
    return q.statuses?.length ? out.filter((p) => q.statuses!.includes(p.status)) : out;
  }

  stats(today = localToday(), account?: PromoAccount): PromotionStats {
    const all = this.list({}, today);
    const s: PromotionStats = { PDM: all.filter((p) => p.account === 'PDM').length, TOP: all.filter((p) => p.account === 'TOP').length, total: all.length, ativa: 0, vencendo: 0, encerrada: 0, planejada: 0, cancelada: 0, seller: 0, ml: 0 };
    for (const p of all.filter((x) => !account || x.account === account)) { s[p.status]++; s[p.origin]++; }
    return s;
  }

  private validate(i: Partial<PromotionInput>, cur?: Row): void {
    const start = i.start_date ?? cur?.start_date; const end = i.end_date ?? cur?.end_date;
    if (!start || !end) throw new Error('Informe as datas de início e fim.');
    if (end < start) throw new Error('A data de fim deve ser igual ou posterior à de início.');
    if (i.discount != null && (i.discount_unit ?? cur?.discount_unit ?? 'pct') === 'pct' && i.discount > 100) throw new Error('Desconto percentual acima de 100%.');
  }

  create(i: PromotionInput & { renewed_from?: number }): Promotion {
    this.validate(i);
    return this.db.transaction(() => {
      const account = i.account ?? 'PDM';
      const dup = this.db.prepare('SELECT id FROM promotions WHERE workspace_id = ? AND account = ? AND name = ? AND start_date = ? AND deleted_at IS NULL').get(this.ws(), account, i.name.trim(), i.start_date);
      if (dup) throw new Error(`Já existe na ${account} a promoção "${i.name.trim()}" começando em ${i.start_date.split('-').reverse().join('/')}.`);
      const id = Number(this.db.prepare(`INSERT INTO promotions (workspace_id, account, project_id, name, origin, kind, discount, discount_unit, start_date, end_date, cancelled, items, url, notes, renewed_from)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(this.ws(), account, i.project_id ?? null, i.name.trim(), i.origin ?? 'seller', i.kind ?? 'desconto', i.discount ?? null,
        i.discount_unit ?? 'pct', i.start_date, i.end_date, i.cancelled ? 1 : 0, i.items ?? '', i.url?.trim() ?? '', i.notes ?? '', i.renewed_from ?? null).lastInsertRowid);
      logHistory(this.db, this.ws(), 'promotion', id, i.renewed_from ? 'promoção renovada' : 'promoção criada', `${account} · ${i.name.trim()}`);
      return this.get(id);
    })();
  }

  update(id: number, p: Partial<PromotionInput>): Promotion {
    const cur = this.row(id);
    this.validate(p, cur);
    const next = {
      account: p.account ?? cur.account, name: p.name?.trim() ?? cur.name, origin: p.origin ?? cur.origin, kind: p.kind ?? cur.kind,
      discount: p.discount !== undefined ? p.discount : cur.discount, discount_unit: p.discount_unit ?? cur.discount_unit,
      start_date: p.start_date ?? cur.start_date, end_date: p.end_date ?? cur.end_date, cancelled: p.cancelled === undefined ? cur.cancelled : p.cancelled ? 1 : 0,
      items: p.items ?? cur.items, url: p.url?.trim() ?? cur.url, notes: p.notes ?? cur.notes, project_id: p.project_id !== undefined ? p.project_id : cur.project_id,
    };
    this.db.prepare(`UPDATE promotions SET account = ?, name = ?, origin = ?, kind = ?, discount = ?, discount_unit = ?, start_date = ?, end_date = ?, cancelled = ?, items = ?, url = ?, notes = ?, project_id = ?, updated_at = ? WHERE id = ?`)
      .run(next.account, next.name, next.origin, next.kind, next.discount, next.discount_unit, next.start_date, next.end_date, next.cancelled, next.items, next.url, next.notes, next.project_id, now(), id);
    if (p.cancelled !== undefined && !!p.cancelled !== !!cur.cancelled) logHistory(this.db, this.ws(), 'promotion', id, p.cancelled ? 'promoção cancelada' : 'promoção reativada', cur.name);
    if (p.end_date && p.end_date !== cur.end_date) logHistory(this.db, this.ws(), 'promotion', id, 'fim alterado', `${cur.end_date} → ${p.end_date}`);
    return this.get(id);
  }

  duplicate(id: number): Promotion {
    const c = this.row(id);
    let name = `${c.name} (cópia)`; let n = 2;
    while (this.db.prepare('SELECT 1 FROM promotions WHERE workspace_id = ? AND account = ? AND name = ? AND start_date = ? AND deleted_at IS NULL').get(this.ws(), c.account, name, c.start_date)) name = `${c.name} (cópia ${n++})`;
    return this.create({ ...c, name, cancelled: false, renewed_from: undefined });
  }

  /** Nova promoção com os mesmos dados; por padrão começa no dia seguinte ao fim (ou hoje, se já acabou) e mantém a duração. */
  renew(id: number, dates: { start_date?: string; end_date?: string } = {}, today = localToday()): Promotion {
    const c = this.row(id);
    const duration = daysBetween(c.start_date, c.end_date);
    const start = dates.start_date ?? (c.end_date >= today ? addDays(c.end_date, 1) : today);
    const end = dates.end_date ?? addDays(start, duration);
    return this.create({ account: c.account, name: c.name, origin: c.origin, kind: c.kind, discount: c.discount, discount_unit: c.discount_unit, start_date: start, end_date: end,
      items: c.items, url: c.url, notes: c.notes, project_id: c.project_id, renewed_from: c.id });
  }

  remove(id: number): void { const r = this.row(id); this.db.prepare('UPDATE promotions SET deleted_at = ? WHERE id = ?').run(now(), id); logHistory(this.db, this.ws(), 'promotion', id, 'enviada para a lixeira', r.name); }
  restore(id: number): void {
    const r = this.row(id, true);
    if (this.db.prepare('SELECT 1 FROM promotions WHERE workspace_id = ? AND account = ? AND name = ? AND start_date = ? AND deleted_at IS NULL AND id <> ?').get(this.ws(), r.account, r.name, r.start_date, id))
      throw new Error('Já existe outra promoção com o mesmo nome e início.');
    this.db.prepare('UPDATE promotions SET deleted_at = NULL WHERE id = ?').run(id); logHistory(this.db, this.ws(), 'promotion', id, 'restaurada', r.name);
  }
  purge(id: number): void {
    const r = this.row(id, true);
    if (!r.deleted_at) throw new Error('Só é possível excluir permanentemente itens que estão na lixeira.');
    this.db.prepare('DELETE FROM promotions WHERE id = ?').run(id); logHistory(this.db, this.ws(), 'promotion', id, 'excluída permanentemente', r.name);
  }

  /**
   * Lançamento em lote: uma promoção por linha, colada do Excel (colunas separadas por TAB) ou digitada com ";".
   * Formatos: "Nome; 16/11/2026; 16/12/2026" (desconto opcional na 4ª coluna, ex.: "15%" ou "R$ 10")
   * ou no estilo da Central de promoções: "DE 16 DE NOVEMBRO A 16 DE DEZEMBRO" seguido do nome na linha de baixo.
   */
  importText(text: string, origin: 'seller' | 'ml' = 'seller', account: PromoAccount = 'PDM', today = localToday()): { created: number; skipped: string[]; errors: string[] } {
    const year = Number(today.slice(0, 4));
    const res = { created: 0, skipped: [] as string[], errors: [] as string[] };
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const entries: { name: string; start: string; end: string; discount: number | null; unit: 'pct' | 'brl'; raw: string }[] = [];
    const range = /^de\s+(.+?)\s+a\s+(.+?)\.*$/i;
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const rm = range.exec(l);
      if (rm && i + 1 < lines.length) {
        const r = parseRange(rm[1], rm[2], year);
        if (!r) { res.errors.push(`Datas não reconhecidas: "${l}"`); i++; continue; }
        entries.push({ name: lines[i + 1], start: r.start, end: r.end, discount: null, unit: 'pct', raw: l }); i++; continue;
      }
      const cols = l.split(/\t|;/).map((c) => c.trim());
      if (cols.length < 3) { res.errors.push(`Linha ignorada (use Nome; início; fim): "${l}"`); continue; }
      const start = parseDate(cols[1], year); let end = parseDate(cols[2], year);
      if (start && end && end < start && !/\d{4}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2}/.test(cols[2])) end = parseDate(`${end.slice(8)}/${end.slice(5, 7)}/${+end.slice(0, 4) + 1}`, year);
      if (!cols[0] || !start || !end) { if (i === 0 && !start) continue; res.errors.push(`Datas inválidas: "${l}"`); continue; }
      let discount: number | null = null; let unit: 'pct' | 'brl' = 'pct';
      if (cols[3]) { const d = Number(cols[3].replace(/r\$|%|\s/gi, '').replace(',', '.')); if (!Number.isNaN(d)) { discount = d; unit = /r\$/i.test(cols[3]) ? 'brl' : 'pct'; } }
      entries.push({ name: cols[0], start, end, discount, unit, raw: l });
    }
    this.db.transaction(() => {
      for (const e of entries) {
        if (this.db.prepare('SELECT 1 FROM promotions WHERE workspace_id = ? AND account = ? AND name = ? AND start_date = ? AND deleted_at IS NULL').get(this.ws(), account, e.name, e.start)) { res.skipped.push(e.name); continue; }
        try { this.create({ account, name: e.name, origin, start_date: e.start, end_date: e.end, discount: e.discount, discount_unit: e.unit }); res.created++; }
        catch (err) { res.errors.push(`${e.name}: ${(err as Error).message}`); }
      }
    })();
    return res;
  }

  /** Aviso de vencimento: uma vez por promoção e data de fim, quando faltar `alertDays` dias ou menos. */
  takeExpiring(today = localToday()): Promotion[] {
    const days = this.alertDays();
    const rows = this.db.prepare(`SELECT p.id, p.workspace_id FROM promotions p WHERE p.deleted_at IS NULL AND p.cancelled = 0 AND p.start_date <= ? AND p.end_date >= ? AND p.end_date <= ?
      AND NOT EXISTS (SELECT 1 FROM promotions n WHERE n.renewed_from = p.id AND n.deleted_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM notification_log WHERE key = 'promo:' || p.id || ':' || p.end_date)`).all(today, today, addDays(today, days)) as { id: number; workspace_id: number }[];
    const log = this.db.prepare("INSERT OR IGNORE INTO notification_log (key) SELECT 'promo:' || id || ':' || end_date FROM promotions WHERE id = ?");
    const out: Promotion[] = [];
    for (const r of rows) { log.run(r.id); if (r.workspace_id === this.ws()) out.push(this.get(r.id)); }
    return out;
  }

  /** Vencendo (sem renovação) para o painel inicial e a central de notificações. */
  expiring(today = localToday()): Promotion[] {
    return this.list({ statuses: ['vencendo'] }, today).filter((p) => !p.renewed_by);
  }
}
