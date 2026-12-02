import { describe, expect, it } from 'bun:test';
import { CVPO_TAX_ID } from '../../src/core/billing/zero-transfer';
import { sql } from '../../src/core/db/sql';
import { newId } from '../../src/core/ids';
import { createSeries } from '../../src/core/series';
import { businessDate } from '../../src/core/time';
import { createTestApp } from '../helpers';
import { companyCif } from '../sales/fixture';
import { extractPdfText } from '../billing-pdf/extract';

const actor = { type: 'user' as const, id: '019a0000-0000-7000-8000-000000000011', requestId: 'zero-transfer' };

type App = Awaited<ReturnType<typeof createTestApp>>;

function json(response: Response): Promise<Record<string, unknown>> {
  return response.json() as Promise<Record<string, unknown>>;
}

async function entityId(ctx: App, code: string): Promise<string> {
  const rows = await ctx.writer.read<{ id: string }>(sql`SELECT id FROM core.legal_entity WHERE code = ${code}`);
  const id = rows[0]?.id;
  if (!id) throw new Error(`sin entidad ${code}`);
  return String(id).toLowerCase();
}

async function series(ctx: App, entity: string, year: number, code: string, prefix: string) {
  await ctx.writer.withWrite(actor, (tx) => createSeries(tx, {
    legal_entity_id: entity,
    doc_type: 'invoice',
    code,
    prefix,
    padding: 4,
    is_default: true,
    verifactu: false,
    year,
  }));
}

async function postContact(ctx: App, name: string, taxId: string): Promise<string> {
  const response = await ctx.app.handle(new Request('http://localhost/v1/contacts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': newId() },
    body: JSON.stringify({
      kind: 'company',
      legal_name: name,
      tax_id: taxId,
      country_code: 'ES',
      language: 'es',
      is_customer: true,
      is_supplier: false,
      is_carrier: false,
      is_logistics_operator: false,
      vat_regime: 'general',
      payment_terms_days: 30,
    }),
  }));
  expect(response.status).toBe(201);
  const body = await json(response);
  const id = String(body.id);
  await ctx.writer.withWrite(actor, async (tx) => {
    tx.write(sql`
      INSERT INTO party.contact_address (
        id, contact_id, kind, line1, postal_code, city, province, country_code, is_default
      ) VALUES (
        CAST(${newId()} AS UUID), CAST(${id} AS UUID), 'billing',
        'Calle del Traspaso 1', '46001', 'Valencia', 'Valencia', 'ES', TRUE
      )
    `);
  });
  return id;
}

async function postInvoice(ctx: App, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const response = await ctx.app.handle(new Request('http://localhost/v1/invoices', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }));
  expect(response.status).toBe(201);
  return json(response);
}

async function validate(ctx: App, id: string): Promise<{ code: string }[]> {
  const response = await ctx.app.handle(new Request(`http://localhost/v1/invoices/${id}/validate`, { method: 'POST' }));
  expect(response.status).toBe(200);
  const body = await json(response);
  return (body.errors as { code: string }[]) ?? [];
}

async function issue(ctx: App, id: string): Promise<Response> {
  return ctx.app.handle(new Request(`http://localhost/v1/invoices/${id}/issue`, {
    method: 'POST',
    headers: { 'Idempotency-Key': newId() },
  }));
}

async function fiscalCount(ctx: App, invoiceId: string): Promise<number> {
  const rows = await ctx.writer.read<{ n: string }>(sql`
    SELECT count(*)::VARCHAR AS n FROM inventory.fiscal_move
    WHERE source_table = 'billing.invoice' AND source_id = CAST(${invoiceId} AS UUID)
  `);
  return Number(rows[0]?.n ?? 0);
}

async function stockCount(ctx: App, invoiceId: string): Promise<number> {
  const rows = await ctx.writer.read<{ n: string }>(sql`
    SELECT count(*)::VARCHAR AS n FROM inventory.stock_move
    WHERE source_table = 'billing.invoice' AND source_id = CAST(${invoiceId} AS UUID)
  `);
  return Number(rows[0]?.n ?? 0);
}

describe('factura a 0 € de P.O a CVPO', () => {
  it('emite el traspaso sin cargo y mantiene el bloqueo para el resto', async () => {
    const ctx = await createTestApp();
    try {
      const po = await entityId(ctx, 'PO');
      const cvpo = await entityId(ctx, 'CVPO');
      const year = Number(businessDate(new Date()).slice(0, 4));
      const yy = String(year).slice(2);
      await series(ctx, po, year, 'PF', `PF${yy}-`);
      await series(ctx, cvpo, year, 'CF', `CF${yy}-`);

      const goods = newId();
      await ctx.writer.withWrite(actor, async (tx) => {
        tx.write(sql`
          INSERT INTO catalog.product (
            id, sku, name, kind, unit, default_tax_code, requires_lot, is_stock_tracked, is_active
          ) VALUES (
            CAST(${goods} AS UUID), 'MUESTRA-CERO', 'Muestra sin cargo', 'merchandise', 'ud',
            'IVA21', FALSE, FALSE, TRUE
          )
        `);
      });

      const buyer = await postContact(ctx, 'C.VINOS P.O', CVPO_TAX_ID);
      const other = await postContact(ctx, 'Cliente Ajeno SL', companyCif());
      const line = { product_id: goods, quantity: 6, unit_price: '0' };

      const priced = await postInvoice(ctx, {
        legal_entity_id: po,
        customer_id: buyer,
        lines: [{ product_id: goods, quantity: 2, unit_price: '10' }],
      });
      expect(priced.zero_transfer).toBe(false);
      expect(priced.total).toBe('24.20');

      const draft = await postInvoice(ctx, { legal_entity_id: po, customer_id: buyer, lines: [line] });
      expect(draft.zero_transfer).toBe(true);
      expect(draft.total).toBe('0.00');
      expect(draft.subtotal).toBe('0.00');
      expect(draft.tax_total).toBe('0.00');
      expect((await validate(ctx, String(draft.id))).map((error) => error.code)).not.toContain('WC_INV_TOTAL_ZERO');

      const issued = await issue(ctx, String(draft.id));
      expect(issued.status).toBe(200);
      const issuedBody = await json(issued);
      expect(String(issuedBody.number).startsWith(`PF${yy}-`)).toBe(true);
      expect((issuedBody.totals as { total: string; tax_total: string; subtotal: string }).total).toBe('0.00');
      expect((issuedBody.totals as { tax_total: string }).tax_total).toBe('0.00');
      expect((issuedBody.totals as { subtotal: string }).subtotal).toBe('0.00');
      const tax = (issuedBody.taxes as { quota: string; rate: string; base: string }[])[0];
      expect(tax?.base).toBe('0.00');
      expect(tax?.quota).toBe('0.00');
      expect(tax?.rate).toBe('21.00');

      const stored = await ctx.writer.read<{ legacy_refs: unknown }>(sql`
        SELECT legacy_refs FROM billing.invoice WHERE id = CAST(${String(draft.id)} AS UUID)
      `);
      const refs = stored[0]?.legacy_refs;
      const parsed = typeof refs === 'string' ? JSON.parse(refs) as { zero_transfer?: boolean } : refs as { zero_transfer?: boolean };
      expect(parsed.zero_transfer).toBe(true);

      const reloaded = await json(await ctx.app.handle(new Request(`http://localhost/v1/invoices/${String(draft.id)}`)));
      expect(reloaded.zero_transfer).toBe(true);
      expect(reloaded.total).toBe('0.00');

      const pdf = await ctx.app.handle(new Request(`http://localhost/v1/invoices/${String(draft.id)}/pdf`));
      if (pdf.status !== 200) {
        const detail = await pdf.text();
        throw new Error(`PDF ${pdf.status}: ${detail}`);
      }
      const text = extractPdfText(new Uint8Array(await pdf.arrayBuffer()));
      expect(text).toContain('Traspaso sin cargo');
      expect(text).toContain('Muestra sin cargo');
      expect(text).toContain('IVA 21%');
      expect(text).toContain('0,00€');
      expect(text.match(/0,00€/gu)?.length).toBeGreaterThanOrEqual(5);

      const blocked = await postInvoice(ctx, { legal_entity_id: po, customer_id: other, lines: [line] });
      expect(blocked.zero_transfer).toBe(false);
      expect((await validate(ctx, String(blocked.id))).map((error) => error.code)).toContain('WC_INV_TOTAL_ZERO');
      const refused = await issue(ctx, String(blocked.id));
      expect(refused.status).toBe(422);
      expect((await json(refused)).code).toBe('WC_INV_TOTAL_ZERO');

      const wrongIssuer = await postInvoice(ctx, { legal_entity_id: cvpo, customer_id: buyer, lines: [line] });
      expect(wrongIssuer.zero_transfer).toBe(false);
      expect((await validate(ctx, String(wrongIssuer.id))).map((error) => error.code)).toContain('WC_INV_TOTAL_ZERO');
      const refusedIssuer = await issue(ctx, String(wrongIssuer.id));
      expect(refusedIssuer.status).toBe(422);
      expect((await json(refusedIssuer)).code).toBe('WC_INV_TOTAL_ZERO');

      const internalId = await postContact(ctx, 'Contacto interno CVPO', companyCif());
      await ctx.writer.withWrite(actor, async (tx) => {
        tx.write(sql`
          UPDATE party.contact
          SET legacy_refs = ${sql.json({ internal: true })}
          WHERE id = CAST(${internalId} AS UUID)
        `);
      });
      const internalDraft = await postInvoice(ctx, { legal_entity_id: po, customer_id: internalId, lines: [line] });
      expect(internalDraft.zero_transfer).toBe(true);
      expect((await validate(ctx, String(internalDraft.id))).map((error) => error.code)).not.toContain('WC_INV_TOTAL_ZERO');
      const internalIssued = await issue(ctx, String(internalDraft.id));
      expect(internalIssued.status).toBe(200);
      expect((await json(internalIssued)).totals).toMatchObject({ total: '0.00', tax_total: '0.00' });

      await ctx.writer.withWrite(actor, async (tx) => {
        tx.write(sql`
          UPDATE billing.invoice
          SET is_intercompany = TRUE
          WHERE id = CAST(${String(blocked.id)} AS UUID)
        `);
      });
      const flagged = await json(await ctx.app.handle(new Request(`http://localhost/v1/invoices/${String(blocked.id)}`)));
      expect(flagged.zero_transfer).toBe(true);
      expect((await validate(ctx, String(blocked.id))).map((error) => error.code)).not.toContain('WC_INV_TOTAL_ZERO');
      const flaggedIssued = await issue(ctx, String(blocked.id));
      expect(flaggedIssued.status).toBe(200);
      expect((await json(flaggedIssued)).totals).toMatchObject({ total: '0.00' });
    } finally {
      await ctx.close();
    }
  });

  it('no vuelve a descontar stock cuando el traspaso ya está marcado', async () => {
    const ctx = await createTestApp();
    try {
      const po = await entityId(ctx, 'PO');
      const year = Number(businessDate(new Date()).slice(0, 4));
      const yy = String(year).slice(2);
      await series(ctx, po, year, 'PF', `PF${yy}-`);
      const buyer = await postContact(ctx, 'C.VINOS P.O', CVPO_TAX_ID);
      const formatId = newId();
      const productId = newId();
      const lotId = newId();
      const warehouseId = newId();
      await ctx.writer.withWrite(actor, async (tx) => {
        tx.write(sql`
          INSERT INTO catalog.format (id, code, name, container, nominal_volume_ml)
          VALUES (CAST(${formatId} AS UUID), 'B075', 'Botella 75 cl', 'bottle', 750)
        `);
        tx.write(sql`
          INSERT INTO catalog.product (
            id, sku, name, kind, unit, format_id, default_tax_code, requires_lot, is_stock_tracked, is_active
          ) VALUES (
            CAST(${productId} AS UUID), 'TINTO-CERO', 'Tinto de muestra', 'wine', 'ud',
            CAST(${formatId} AS UUID), 'IVA21', TRUE, TRUE, TRUE
          )
        `);
        tx.write(sql`
          INSERT INTO inventory.lot (id, producer_entity_id, code, kind, vintage, origin)
          VALUES (
            CAST(${lotId} AS UUID), CAST(${po} AS UUID), 'L26ZERO1', 'bottled', 2026, 'opening_count'
          )
        `);
        tx.write(sql`
          INSERT INTO inventory.tax_warehouse (id, legal_entity_id, cae, activity_code, name, is_test)
          VALUES (
            CAST(${warehouseId} AS UUID), CAST(${po} AS UUID), 'ES000000ZERO1', 'V1', 'Fábrica ejemplo', TRUE
          )
        `);
      });

      const line = { product_id: productId, quantity: 6, unit_price: '0', lot_id: lotId };
      const open = await postInvoice(ctx, { legal_entity_id: po, customer_id: buyer, lines: [line] });
      expect(open.moves_stock).toBe(true);
      const issuedOpen = await issue(ctx, String(open.id));
      expect(issuedOpen.status).toBe(200);
      expect(await fiscalCount(ctx, String(open.id))).toBe(1);
      expect(await stockCount(ctx, String(open.id))).toBe(0);

      const marked = await postInvoice(ctx, {
        legal_entity_id: po,
        customer_id: buyer,
        stock_already_deducted: true,
        stock_already_reason: 'Las botellas ya salieron como muestras',
        lines: [line],
      });
      expect(marked.stock_already_deducted).toBe(true);
      expect(marked.moves_stock).toBe(false);
      expect(marked.zero_transfer).toBe(true);
      const before = await fiscalCount(ctx, String(marked.id));
      const issuedMarked = await issue(ctx, String(marked.id));
      expect(issuedMarked.status).toBe(200);
      expect((await json(issuedMarked)).totals).toMatchObject({ total: '0.00', tax_total: '0.00' });
      expect(before).toBe(0);
      expect(await fiscalCount(ctx, String(marked.id))).toBe(0);
      expect(await stockCount(ctx, String(marked.id))).toBe(0);
    } finally {
      await ctx.close();
    }
  });
});
