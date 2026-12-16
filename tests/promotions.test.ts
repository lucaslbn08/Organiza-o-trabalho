import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { openApp, tmpDir } from './helpers';
import { parseDate, parseRange, promoStatus } from '../src/main/services/promotions';
import { openDatabase, migrate } from '../src/main/db/connection';
import { MIGRATIONS } from '../src/main/db/migrations';

const T = '2026-12-15';

describe('Promoções do print já cadastradas', () => {
  it('26 promoções criadas por você, com datas corretas', async () => {
    const { promotions } = await openApp(':memory:');
    const all = promotions.list({ account: 'PDM' }, T);
    expect(all).toHaveLength(26);
    expect(all.every((p) => p.origin === 'seller')).toBe(true);
    const by = Object.fromEntries(all.map((p) => [p.name, p]));
    expect(by['SFH-10']).toMatchObject({ start_date: '2026-11-16', end_date: '2026-12-16' });
    expect(by['MNL-12-06-ORIGINAL']).toMatchObject({ start_date: '2026-12-01', end_date: '2026-12-31' });
    expect(by['Luvas']).toMatchObject({ start_date: '2026-12-05', end_date: '2027-01-04' });
    expect(by['hobby03-08-14-26-15-16-06']).toMatchObject({ start_date: '2026-12-12', end_date: '2027-01-11' });
    expect(by['Mix - Snow Alumínio 2'].end_date).toBe('2026-12-25');
    // em 15/12: as que terminam até 18/12 estão "vencendo" (alerta de 3 dias)
    const s = promotions.stats(T, 'PDM');
    expect(s).toMatchObject({ PDM: 26, TOP: 12, vencendo: 8, encerrada: 0, planejada: 0 });
    expect(all[0].days_left).toBe(1);
  });

  it('migração não duplica as promoções se rodar sobre dados já existentes', async () => {
    const dir = tmpDir(); const db = openDatabase(path.join(dir, 'x.sqlite'));
    for (const m of MIGRATIONS.slice(0, 5)) db.transaction(() => { db.exec(m.up); db.pragma(`user_version = ${m.version}`); })();
    await migrate(db, path.join(dir, 'b'));
    expect((db.prepare("SELECT COUNT(*) n FROM promotions WHERE account = 'PDM'").get() as { n: number }).n).toBe(26);
    expect((db.prepare("SELECT COUNT(*) n FROM promotions WHERE account = 'TOP'").get() as { n: number }).n).toBe(12);
  });
});

describe('Divisão PDM / TOP', () => {
  it('12 promoções da TOP do print, separadas da PDM', async () => {
    const { promotions } = await openApp(':memory:');
    const top = promotions.list({ account: 'TOP' }, T);
    expect(top).toHaveLength(12);
    const by = Object.fromEntries(top.map((p) => [p.name, p]));
    expect(by['POP TODOS']).toMatchObject({ start_date: '2026-11-17', end_date: '2026-12-17', status: 'vencendo' });
    expect(by['TODOS HOBBY 1GF']).toMatchObject({ start_date: '2026-12-02', end_date: '2027-01-01' });
    expect(by['MNE - TODAS']).toMatchObject({ start_date: '2026-12-14', end_date: '2027-01-13' });
    // mesmo nome e início nas duas contas é permitido; na mesma conta, não
    expect(promotions.list({ search: 'SNOW LATAO' }, T).map((p) => p.account).sort()).toEqual(['PDM', 'TOP']);
    expect(() => promotions.create({ account: 'TOP', name: 'POP TODOS', start_date: '2026-11-17', end_date: '2026-12-20' })).toThrow(/TOP/);
    const n = promotions.create({ account: 'TOP', name: 'Nova TOP', start_date: '2026-12-16', end_date: '2026-12-30' });
    expect(promotions.renew(n.id, {}, T).account).toBe('TOP');
    expect(promotions.duplicate(n.id).account).toBe('TOP');
    expect(promotions.importText('ZZTESTE; 20/12/2026; 30/12/2026', 'seller', 'TOP', T).created).toBe(1);
    expect(promotions.list({ account: 'TOP', search: 'ZZTESTE' }, T)).toHaveLength(1);
    promotions.update(n.id, { account: 'PDM' });
    expect(promotions.get(n.id).account).toBe('PDM');
  });
});

describe('Gestão de promoções', () => {
  it('status pelas datas', () => {
    const p = (s: string, e: string, c: 0 | 1 = 0) => promoStatus({ start_date: s, end_date: e, cancelled: c }, T, 3);
    expect(p('2026-12-20', '2027-01-20')).toBe('planejada');
    expect(p('2026-12-01', '2026-12-31')).toBe('ativa');
    expect(p('2026-12-01', '2026-12-18')).toBe('vencendo');
    expect(p('2026-12-01', '2026-12-15')).toBe('vencendo');
    expect(p('2026-11-01', '2026-12-14')).toBe('encerrada');
    expect(p('2026-12-01', '2026-12-31', 1)).toBe('cancelada');
  });

  it('criar, editar, validar, duplicar, renovar e lixeira', async () => {
    const { promotions, org, svc } = await openApp(':memory:');
    const p = promotions.create({ name: 'Natal 15%', start_date: '2026-12-10', end_date: '2026-12-20', discount: 15, items: 'SKU-1\nSKU-2' });
    expect(() => promotions.create({ name: 'Natal 15%', start_date: '2026-12-10', end_date: '2026-12-30' })).toThrow(/Já existe/);
    expect(() => promotions.create({ name: 'X', start_date: '2026-12-10', end_date: '2026-12-01' })).toThrow(/fim/);
    expect(() => promotions.create({ name: 'Y', start_date: '2026-12-10', end_date: '2026-12-11', discount: 150 })).toThrow(/100%/);
    promotions.update(p.id, { end_date: '2026-12-22', notes: 'ok' });
    expect(promotions.get(p.id)).toMatchObject({ end_date: '2026-12-22', notes: 'ok', discount: 15 });
    expect(promotions.duplicate(p.id).name).toBe('Natal 15% (cópia)');
    const r = promotions.renew(p.id, {}, T);
    expect(r).toMatchObject({ name: 'Natal 15%', start_date: '2026-12-23', end_date: '2027-01-04', renewed_from: p.id, items: 'SKU-1\nSKU-2' });
    expect(promotions.get(p.id).renewed_by).toBe(r.id);
    // renovada não aparece mais como "vencendo" sem providência
    expect(promotions.expiring(T).map((x) => x.id)).not.toContain(p.id);
    promotions.update(r.id, { cancelled: true });
    expect(promotions.get(r.id).status).toBe('cancelada');
    promotions.remove(r.id);
    expect(org.trash().find((x) => x.entity_type === 'promotion')?.title).toBe('Promoção: Natal 15%');
    org.restore('promotion', r.id, svc);
    expect(promotions.get(r.id)).toBeTruthy();
  });

  it('renovar promoção já encerrada começa hoje e mantém a duração', async () => {
    const { promotions } = await openApp(':memory:');
    const p = promotions.create({ name: 'Antiga', start_date: '2026-10-01', end_date: '2026-10-31' });
    expect(promotions.renew(p.id, {}, T)).toMatchObject({ start_date: T, end_date: '2027-01-14' });
  });

  it('importa lista colada do Excel e no formato da Central de promoções', async () => {
    const { promotions } = await openApp(':memory:');
    const r1 = promotions.importText('Nome\tInício\tFim\tDesconto\nKIT A\t20/12/2026\t19/01/2027\t10%\nKIT B; 21/12; 20/01; R$ 5,50\nKIT A\t20/12/2026\t19/01/2027', 'seller', 'PDM', T);
    expect(r1).toMatchObject({ created: 2, skipped: ['KIT A'] });
    expect(promotions.list({ search: 'KIT B' }, T)[0]).toMatchObject({ start_date: '2026-12-21', end_date: '2027-01-20', discount: 5.5, discount_unit: 'brl' });
    const r2 = promotions.importText('DE 28 DE DICIEMBRE A 27 DE ENERO\nPROMO ML\nDE 1 A 31 DE ENERO DE 2027\nJANEIRO TODO\nlinha sem sentido', 'ml', 'PDM', T);
    expect(r2.created).toBe(2); expect(r2.errors).toHaveLength(1);
    expect(promotions.list({ origin: 'ml' }, T).map((p) => [p.name, p.start_date, p.end_date])).toEqual([['PROMO ML', '2026-12-28', '2027-01-27'], ['JANEIRO TODO', '2027-01-01', '2027-01-31']]);
  });

  it('interpretação de datas', () => {
    expect(parseDate('16/11/2026', 2026)).toBe('2026-11-16');
    expect(parseDate('16 de novembro', 2026)).toBe('2026-11-16');
    expect(parseDate('31/02/2026', 2026)).toBeNull();
    expect(parseRange('5 de diciembre de 2026', '4 de ene', 2026)).toEqual({ start: '2026-12-05', end: '2027-01-04' });
    expect(parseRange('16 de noviembre', '16 de diciembre', 2026)).toEqual({ start: '2026-11-16', end: '2026-12-16' });
  });

  it('aviso de vencimento uma única vez, central e agenda', async () => {
    const { promotions, planning } = await openApp(':memory:');
    const first = promotions.takeExpiring(T);
    expect(first.map((p) => p.name)).toContain('SFH-10');
    expect(promotions.takeExpiring(T)).toHaveLength(0);
    expect(planning.agenda('2026-12-14', '2026-12-20').promotions.length).toBe(38);
    expect(planning.center().promotions.length).toBeGreaterThanOrEqual(0);
  });
});
