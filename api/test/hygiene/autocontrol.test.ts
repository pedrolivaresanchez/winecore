import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sql } from '../../src/core/db/sql';
import { businessDate } from '../../src/core/time';
import {
  MAINTENANCE_ITEMS,
  STALE_AFTER_DAYS,
  addCivilDays,
  annotatedLabel,
  crlOutOfRange,
  isStale,
  lateEntry,
  weekdayIndex,
} from '../../src/core/hygiene/autocontrol/rules';
import { call, type TestApp } from '../cellar-api/fixtures';
import { createTestApp } from '../helpers';

const CELLAR = 'bodega@winecore.test';
const ADVISOR = 'asesor@winecore.test';
const root = join(import.meta.dir, '../../..');

function today(): string {
  return businessDate(new Date());
}

function mondayOnOrBefore(iso: string): string {
  return addCivilDays(iso, -weekdayIndex(iso));
}

function items(result: 'si' | 'no' | 'blank' = 'si') {
  return MAINTENANCE_ITEMS.map((item) => ({ code: item.code, result }));
}

async function books(ctx: TestApp) {
  const rows = await ctx.writer.read<Record<string, string>>(sql`
    SELECT
      (SELECT count(*)::VARCHAR FROM inventory.stock_move) AS stock_move,
      (SELECT count(*)::VARCHAR FROM inventory.fiscal_move) AS fiscal_move,
      (SELECT count(*)::VARCHAR FROM regulatory.silicie_entry) AS silicie,
      (SELECT count(*)::VARCHAR FROM regulatory.sisv_entry) AS sisv
  `);
  return rows[0];
}

describe('reglas del libro de autocontrol', () => {
  it('la migración y las semillas no traen hojas antiguas', () => {
    const migration = readFileSync(join(root, 'api/db/migrations/0059_autocontrol.sql'), 'utf8');
    expect(migration.toLowerCase()).not.toContain('insert');
    expect(migration).not.toContain('32124001');
    expect(migration).not.toContain('2022-01-04');
    expect(migration).not.toContain('2023-09-21');
    for (const file of ['api/db/seed.ts', 'api/db/seed-demo.ts']) {
      const source = readFileSync(join(root, file), 'utf8');
      expect(source).not.toContain('maintenance_check');
      expect(source).not.toContain('so2_dose');
      expect(source).not.toContain('cleaning_week');
      expect(source).not.toContain('water_check');
      expect(source).not.toContain('corrective_incident');
    }
  });

  it('marca la anotación tardía y el cloro fuera de 0,2–1,0', () => {
    expect(lateEntry('2026-12-15', '2026-12-16')).toEqual({ entered_late: true, annotated_on: '2026-12-16' });
    expect(lateEntry('2026-12-16', '2026-12-16').entered_late).toBe(false);
    expect(annotatedLabel('2026-12-16')).toBe('anotado el 16/12/2026');
    expect(crlOutOfRange('0.200')).toBe(false);
    expect(crlOutOfRange('1.000')).toBe(false);
    expect(crlOutOfRange('0.199')).toBe(true);
    expect(crlOutOfRange('1.001')).toBe(true);
    expect(isStale(null, '2026-12-16')).toBe(true);
    expect(isStale(addCivilDays('2026-12-16', -STALE_AFTER_DAYS), '2026-12-16')).toBe(false);
    expect(isStale(addCivilDays('2026-12-16', -(STALE_AFTER_DAYS + 1)), '2026-12-16')).toBe(true);
    expect(weekdayIndex('2026-12-14')).toBe(0);
  });
});

describe('autocontrol', () => {
  it('anota las cinco hojas, avisa el cloro, enlaza la incidencia y no toca los libros', async () => {
    const ctx = await createTestApp({ mcpRatePerMinute: 1000 });
    try {
      const day = today();
      const yesterday = addCivilDays(day, -1);
      const before = await books(ctx);

      const stale = await call(ctx, 'GET', '/v1/hygiene/autocontrol/status');
      expect(stale.status).toBe(200);
      expect(stale.body.stale).toBe(true);
      expect(stale.body.checks).toHaveLength(3);

      const panel = await call(ctx, 'GET', '/v1/dashboard?entity=both');
      expect((panel.body.autocontrol as { count: number }).count).toBe(3);

      const denied = await call(ctx, 'POST', '/v1/hygiene/autocontrol/maintenance', {
        checked_on: day,
        responsible: 'Pedro Olivares',
        signature: 'Pedro Olivares',
        no_incidents: true,
        items: items('blank'),
      }, ADVISOR);
      expect(denied.status).toBe(403);
      const readable = await call(ctx, 'GET', '/v1/hygiene/autocontrol/maintenance', undefined, ADVISOR);
      expect(readable.status).toBe(200);

      const future = await call(ctx, 'POST', '/v1/hygiene/autocontrol/maintenance', {
        checked_on: addCivilDays(day, 1),
        responsible: 'Pedro Olivares',
        signature: 'Pedro Olivares',
        no_incidents: true,
        items: items('blank'),
      }, CELLAR);
      expect(future.status).toBe(422);

      const withIncident = await call(ctx, 'POST', '/v1/hygiene/autocontrol/maintenance', {
        checked_on: day,
        responsible: 'Pedro Olivares',
        signature: 'Pedro Olivares',
        no_incidents: true,
        items: items('si'),
        incident: {
          occurred_on: day,
          description: 'Un desagüe lento',
          corrective_action: 'Destapar',
          signature: 'Pedro Olivares',
        },
      }, CELLAR);
      expect(withIncident.status).toBe(422);

      const late = await call(ctx, 'POST', '/v1/hygiene/autocontrol/maintenance', {
        checked_on: yesterday,
        responsible: 'Pedro Olivares',
        signature: 'Pedro Olivares',
        no_incidents: false,
        items: items('blank').map((item, index) => (index === 0 ? { ...item, result: 'no' as const } : item)),
      }, CELLAR);
      expect(late.status).toBe(201);
      expect(late.body.entered_late).toBe(true);
      expect(late.body.annotated_label).toBe(`anotado el ${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`);
      expect(late.body.created_by).toBeTruthy();
      expect(late.body.created_at).toBeTruthy();
      expect(late.body.checked_on).toBe(yesterday);
      expect(late.body.no_count).toBe(1);
      expect(late.body.blank_count).toBe(MAINTENANCE_ITEMS.length - 1);
      const maintenanceId = String(late.body.id);

      const current = await call(ctx, 'POST', '/v1/hygiene/autocontrol/maintenance', {
        checked_on: day,
        responsible: 'Esmeralda Caballero',
        signature: 'Esmeralda Caballero',
        no_incidents: true,
        items: items('si'),
      }, CELLAR);
      expect(current.status).toBe(201);
      expect(current.body.entered_late).toBe(false);
      expect(current.body.annotated_label).toBeNull();
      const clearId = String(current.body.id);

      const linked = await call(ctx, 'POST', '/v1/hygiene/autocontrol/incidents', {
        occurred_on: yesterday,
        description: 'La despalilladora no arranca',
        corrective_action: 'Revisar el diferencial',
        signature: 'Pedro Olivares',
        maintenance_check_id: maintenanceId,
      }, CELLAR);
      expect(linked.status).toBe(201);
      expect(linked.body.source_label).toContain('mantenimiento');
      expect(linked.body.entered_late).toBe(true);

      const blocked = await call(ctx, 'POST', '/v1/hygiene/autocontrol/incidents', {
        occurred_on: day,
        description: 'No debería enlazarse',
        corrective_action: 'Ninguna',
        signature: 'Pedro Olivares',
        maintenance_check_id: clearId,
      }, CELLAR);
      expect(blocked.status).toBe(422);

      const so2 = await call(ctx, 'POST', '/v1/hygiene/autocontrol/so2', {
        dosed_on: day,
        lot_code: '.',
        product_name: 'Tinto Bobal',
        stage: 'Fin de fermentación',
        so2_lot: 'LOTE-PRUEBA',
        dose: '33,3 ml/hl',
        signature: 'Pedro Olivares',
      }, CELLAR);
      expect(so2.status).toBe(201);
      expect(so2.body.dose).toBe('33,3 ml/hl');
      expect(so2.body.entered_late).toBe(false);

      const monday = mondayOnOrBefore(day);
      const markDay = [0, 1, 2, 3, 4].filter((index) => addCivilDays(monday, index) <= day).at(-1) ?? 0;
      const week = await call(ctx, 'POST', '/v1/hygiene/autocontrol/cleaning', {
        week_start: monday,
        execution_responsible: 'Pedro Olivares',
        surveillance_responsible: 'Esmeralda Caballero',
        no_incidents: false,
        closed_days: [5, 6],
        marks: [{ area: 'cellar_floors', day: markDay, executed: true, watched: true }],
      }, CELLAR);
      expect(week.status).toBe(201);
      expect(week.body.entered_late).toBe(false);
      expect(week.body.mark_count).toBe(1);
      expect(week.body.closed_days).toEqual([5, 6]);
      const weekId = String(week.body.id);

      const notMonday = await call(ctx, 'POST', '/v1/hygiene/autocontrol/cleaning', {
        week_start: weekdayIndex(day) === 0 ? addCivilDays(day, 1) : day,
        execution_responsible: 'Pedro Olivares',
        surveillance_responsible: 'Pedro Olivares',
        no_incidents: true,
        closed_days: [],
        marks: [],
      }, CELLAR);
      expect(notMonday.status).toBe(422);

      const closedMark = await call(ctx, 'POST', '/v1/hygiene/autocontrol/cleaning', {
        week_start: addCivilDays(monday, -7),
        execution_responsible: 'Pedro Olivares',
        surveillance_responsible: 'Pedro Olivares',
        no_incidents: true,
        closed_days: [5, 6],
        marks: [{ area: 'presses', day: 5, executed: true, watched: false }],
      }, CELLAR);
      expect(closedMark.status).toBe(422);

      const duplicate = await call(ctx, 'POST', '/v1/hygiene/autocontrol/cleaning', {
        week_start: monday,
        execution_responsible: 'Pedro Olivares',
        surveillance_responsible: 'Pedro Olivares',
        no_incidents: true,
        closed_days: [],
        marks: [],
      }, CELLAR);
      expect(duplicate.status).toBe(422);

      const fromWeek = await call(ctx, 'POST', '/v1/hygiene/autocontrol/incidents', {
        occurred_on: day,
        description: 'Suelo de bodega resbaladizo',
        corrective_action: 'Secar y señalizar',
        signature: 'Esmeralda Caballero',
        cleaning_week_id: weekId,
      }, CELLAR);
      expect(fromWeek.status).toBe(201);

      const waterOk = await call(ctx, 'POST', '/v1/hygiene/autocontrol/water', {
        sampled_on: day,
        sampled_time: '09:30',
        sampling_point: 'Pila',
        crl_mg_l: '0.5',
        organoleptic: 'C',
        responsible: 'Esmeralda Caballero',
        signature: 'Esmeralda Caballero',
      }, CELLAR);
      expect(waterOk.status).toBe(201);
      expect(waterOk.body.warnings).toEqual([]);
      expect(waterOk.body.crl_out_of_range).toBe(false);
      expect(waterOk.body.crl_mg_l).toBe('0.500');

      const waterLow = await call(ctx, 'POST', '/v1/hygiene/autocontrol/water', {
        sampled_on: yesterday,
        sampled_time: '08:00',
        sampling_point: 'Grifo de envasado',
        crl_mg_l: '0.1',
        organoleptic: 'NC',
        responsible: 'Esmeralda Caballero',
        signature: 'Esmeralda Caballero',
      }, CELLAR);
      expect(waterLow.status).toBe(201);
      expect(waterLow.body.crl_out_of_range).toBe(true);
      expect(waterLow.body.warnings).toEqual(['El cloro residual está fuera de 0,2–1,0 mg/l.']);
      expect(waterLow.body.entered_late).toBe(true);

      const edge = await call(ctx, 'POST', '/v1/hygiene/autocontrol/water', {
        sampled_on: day,
        sampled_time: '10:00',
        sampling_point: 'Pila',
        crl_mg_l: '1.0',
        organoleptic: 'C',
        responsible: 'Esmeralda Caballero',
        signature: 'Esmeralda Caballero',
      }, CELLAR);
      expect(edge.status).toBe(201);
      expect(edge.body.crl_out_of_range).toBe(false);

      expect(await books(ctx)).toEqual(before);

      const listed = await call(ctx, 'GET', `/v1/hygiene/autocontrol/maintenance?from=${yesterday}&to=${day}`);
      expect(listed.status).toBe(200);
      expect((listed.body.items as unknown[]).length).toBe(2);

      const sheet = await ctx.app.handle(new Request(`http://localhost/v1/hygiene/autocontrol/maintenance/${maintenanceId}?format=pdf`, {
        headers: { 'x-dev-user': CELLAR },
      }));
      expect(sheet.status).toBe(200);
      expect(sheet.headers.get('content-type')).toContain('application/pdf');
      const bytes = new Uint8Array(await sheet.arrayBuffer());
      expect(Buffer.from(bytes.subarray(0, 5)).toString()).toBe('%PDF-');

      const blank = await ctx.app.handle(new Request(`http://localhost/v1/hygiene/autocontrol/so2?format=pdf&from=2020-01-01&to=2020-01-31`, {
        headers: { 'x-dev-user': CELLAR },
      }));
      expect(blank.status).toBe(200);
      expect(Buffer.from(new Uint8Array(await blank.arrayBuffer()).subarray(0, 5)).toString()).toBe('%PDF-');

      const fresh = await call(ctx, 'GET', '/v1/hygiene/autocontrol/status');
      expect(fresh.body.stale).toBe(false);
      const quiet = await call(ctx, 'GET', '/v1/dashboard?entity=both');
      expect((quiet.body.autocontrol as { count: number }).count).toBe(0);

      const prepared = await mcp(ctx, 'hygiene_autocontrol_so2_record_prepare', {
        dosed_on: day,
        lot_code: 'EÑ-22',
        product_name: 'Tinto Bobal',
        stage: 'Crianza',
        so2_lot: 'LOTE-MCP',
        dose: '4 g/hl',
        signature: 'Pedro Olivares',
      });
      expect(prepared.error).toBe(false);
      const committed = await mcp(ctx, 'hygiene_autocontrol_so2_record_commit', {
        confirmation_token: (prepared.data as { confirmation_token: string }).confirmation_token,
      });
      expect(committed.error).toBe(false);
      const viaMcp = await mcp(ctx, 'hygiene_autocontrol_so2_list', { from: day, to: day });
      expect(viaMcp.error).toBe(false);
      expect(((viaMcp.data as { items: unknown[] }).items).length).toBeGreaterThanOrEqual(2);
      expect(await books(ctx)).toEqual(before);
    } finally {
      await ctx.close();
    }
  });
});

async function mcp(ctx: TestApp, name: string, args: unknown): Promise<{ error: boolean; data: Record<string, unknown> }> {
  const response = await ctx.app.handle(new Request('http://localhost/m2m/mcp', {
    method: 'POST',
    headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  }));
  const body = await response.json() as { result?: { isError?: boolean; content?: { type: string; text: string }[] } };
  if (!body.result) throw new Error(`${name}: ${response.status} ${JSON.stringify(body)}`);
  const block = body.result.content?.[0];
  return { error: body.result.isError === true, data: block?.type === 'text' ? JSON.parse(block.text) as Record<string, unknown> : {} };
}
