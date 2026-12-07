import { describe, expect, it } from 'bun:test';
import { PDFDocument } from 'pdf-lib';
import { computeInvoice } from '../../src/core/billing/compute';
import { IVA21 } from '../../src/core/billing/taxCodes';
import { renderInvoicePdf } from '../../src/core/billing/pdf/render';
import type { InvoiceLang, InvoiceLineView, IssuedInvoice } from '../../src/core/billing/pdf/types';
import { money } from '../../src/core/money';
import { renderDocumentPdfStrict, type DocumentPdfInput } from '../../src/core/pdf/document';
import { EMPTY_DOCUMENT_PROFILE } from '../../src/core/pdf/profile';
import { extractPdfPages, extractPdfText } from './extract';

const FOOTER = [
  'www.example.com',
  '',
  'Nº de cuenta: IBAN ES00 0000 0000 00 0000000000',
  '',
  'Nº Operador SHC: AN0000EJEMPLO',
];

const REGISTRY = 'Inscrita en el Registro Mercantil de Valencia, Tomo 11234, Folio 89, Hoja V-234567, Inscripción 1.ª';

const WINE = 'Tinto Crianza Ejemplo Reserva Especial 2023 0,75 L';

function invoice(options: {
  lines: number;
  type?: 'F1' | 'F2';
  variant?: 'po' | 'cvpo';
  ship?: boolean;
  refs?: boolean;
  delivery?: boolean;
  notes?: string | null;
  customerNote?: string | null;
}): IssuedInvoice {
  const inputs = Array.from({ length: options.lines }, (_, index) => ({
    qty: '6',
    unitPrice: '8.25',
    description: options.lines === 1 ? WINE : `${WINE} ${String(index + 1).padStart(2, '0')}`,
    lotCode: `L25-T${String(index + 1).padStart(2, '0')}`,
  }));
  const computed = computeInvoice({
    lines: inputs.map((line) => ({
      qty: money.fromString(line.qty),
      unitPrice: money.fromString(line.unitPrice),
      discountPct: money.fromString('0'),
      taxCode: IVA21,
    })),
    paymentTerms: { days: [30] },
    issueDate: '2026-03-10',
  });
  const lines: InvoiceLineView[] = inputs.map((line, index) => ({
    lineNo: index + 1,
    sku: null,
    description: line.description,
    lotCode: line.lotCode,
    quantity: line.qty,
    unit: 'Botellas',
    unitPrice: line.unitPrice,
    discountPct: '0',
    taxCode: IVA21.code,
    lineBase: money.toString(computed.lines[index]?.lineBase ?? money.fromString('0')),
  }));
  const simplified = (options.type ?? 'F2') === 'F2';
  return {
    id: '019a0000-0000-7000-8000-000000000105',
    legalEntityCode: 'CVPO',
    seriesCode: simplified ? 'CS' : 'CF',
    number: simplified ? 'CS26-0004' : 'CF26-0015',
    invoiceType: options.type ?? 'F2',
    issueDate: '2026-03-10',
    operationDate: null,
    language: 'es',
    description: 'Venta de vino',
    currency: 'EUR',
    issuer: {
      legalName: 'Comercializadora Vitivinícola del Pozo S.L.',
      tradeName: 'CVPO',
      taxId: 'B12345678',
      taxIdType: 'nif',
      address: {
        line1: 'Camino de la Bodega 14',
        line2: 'Polígono Industrial Norte',
        postalCode: '46370',
        city: 'Chiva',
        province: 'Valencia',
        countryCode: 'ES',
      },
      registryData: REGISTRY,
    },
    customer: simplified
      ? {
          legalName: 'Consumidor final',
          tradeName: null,
          taxId: '',
          taxIdType: 'none',
          address: {
            line1: 'Mostrador',
            line2: null,
            postalCode: '46370',
            city: 'Chiva',
            province: 'Valencia',
            countryCode: 'ES',
          },
          registryData: null,
        }
      : {
          legalName: 'Distribuciones Ejemplo del Levante S.L.',
          tradeName: null,
          taxId: 'B11111111',
          taxIdType: 'nif',
          address: {
            line1: 'Calle del Cliente 22',
            line2: null,
            postalCode: '28001',
            city: 'Madrid',
            province: 'Madrid',
            countryCode: 'ES',
          },
          registryData: null,
          phone: '+34 000 000 000',
          email: 'compras@example.com',
        },
    lines,
    taxes: computed.taxes.map((tax) => ({
      taxCode: tax.taxCode.code,
      rate: tax.rate.toFixed(),
      base: money.toString(tax.base),
      quota: money.toString(tax.quota),
      surchargeRate: tax.surchargeRate.toFixed(),
      surchargeQuota: money.toString(tax.surchargeQuota),
      withholdingRate: tax.withholdingRate.toFixed(),
      withholding: money.toString(tax.withholding),
      legalMentionEs: tax.taxCode.legalMentionEs,
      legalMentionEn: tax.taxCode.legalMentionEn,
      exemption: tax.taxCode.exemption,
      qualification: tax.taxCode.qualification,
    })),
    subtotal: money.toString(computed.subtotal),
    taxTotal: money.toString(computed.taxTotal),
    surchargeTotal: money.toString(computed.surchargeTotal),
    withholdingTotal: money.toString(computed.withholdingTotal),
    importeTotal: money.toString(computed.importeTotal),
    totalToPay: money.toString(computed.totalToPay),
    dues: computed.dues.map((due, index) => ({
      seq: index + 1,
      dueDate: due.dueDate,
      amount: money.toString(due.amount),
    })),
    legalMentions: [],
    notes: options.notes === undefined ? 'Nota interna de almacén. No imprimir.' : options.notes,
    customerNote: options.customerNote ?? null,
    incoterm: null,
    paymentMethod: 'transfer',
    rectifications: [],
    profile: {
      ...EMPTY_DOCUMENT_PROFILE,
      variant: options.variant ?? 'cvpo',
      email: 'info@example.com',
      phone: '+34 000 000 000',
      website: 'www.example.com',
      footerLines: FOOTER,
    },
    shipTo: options.ship
      ? {
          name: 'Almacén Central Ejemplo',
          line1: 'Avenida del Almacén 20',
          line2: null,
          postalCode: '18000',
          city: 'Granada',
          province: 'Granada',
          countryCode: 'ES',
        }
      : null,
    customerReferences: options.refs ? 'PEDIDO 0001\nCENTRO 0059' : null,
    deliveryNoteNumbers: options.delivery ? ['A26-0007'] : [],
    verifactu: { active: false, qrUrl: null, qrModules: null },
    pdfAttachmentId: null,
    zeroTransfer: false,
  };
}

function delivery(lines: number, lang: 'es' | 'en'): DocumentPdfInput {
  const rows = Array.from({ length: lines }, (_, index) => ({
    description: `${WINE} ${String(index + 1).padStart(2, '0')}`,
    quantity: '6',
    unit: 'Botellas',
    unit_price: '8.25',
    line_base: '49.50',
    tax_code: 'IVA21',
    tax_rate: '21',
    lot: `L25-${index + 1}`,
  }));
  const subtotal = (49.5 * lines).toFixed(2);
  const vat = (49.5 * lines * 0.21).toFixed(2);
  return {
    lang,
    title: lang === 'en' ? 'Delivery note' : 'Albarán',
    number: 'A26-0015',
    issueDate: '2026-03-10',
    dueLabel: null,
    dueDate: null,
    status: lang === 'en' ? 'Issued' : 'Emitido',
    partyLabel: lang === 'en' ? 'Customer' : 'Cliente',
    seller: {
      legalName: 'Comercializadora Vitivinícola del Pozo S.L.',
      taxId: 'B12345678',
      addressLine: 'Camino de la Bodega 14',
      addressLine2: 'Polígono Industrial Norte',
      postalCode: '46370',
      city: 'Chiva',
      province: 'Valencia',
      tradeName: 'CVPO',
    },
    customerName: 'Distribuciones Ejemplo del Levante S.L.',
    customer: {
      legalName: 'Distribuciones Ejemplo del Levante S.L.',
      taxId: 'B11111111',
      address: {
        line1: 'Calle del Cliente 22',
        line2: null,
        postalCode: '28001',
        city: 'Madrid',
        province: 'Madrid',
        countryCode: 'ES',
      },
      phone: '+34 000 000 000',
      email: 'compras@example.com',
    },
    description: null,
    lines: rows,
    priced: true,
    totals: { subtotal, vat, withholding: null, total: (Number(subtotal) + Number(vat)).toFixed(2) },
    note: lang === 'en' ? 'Delivery note. This is not an invoice.' : 'Albarán de entrega. No es una factura.',
    profile: {
      ...EMPTY_DOCUMENT_PROFILE,
      variant: 'cvpo',
      email: 'info@example.com',
      phone: '+34 000 000 000',
      website: 'www.example.com',
      footerLines: FOOTER,
    },
    shipTo: {
      name: 'Almacén Central Ejemplo',
      line1: 'Avenida del Almacén 20',
      line2: null,
      postalCode: '18000',
      city: 'Granada',
      province: 'Granada',
      countryCode: 'ES',
    },
    customerReferences: 'PEDIDO 0001',
  };
}

async function pageCount(bytes: Uint8Array): Promise<number> {
  return (await PDFDocument.load(bytes)).getPageCount();
}

function expectLegalFooter(text: string, lang: InvoiceLang): void {
  expect(text).toContain('IBAN ES00 0000 0000 00 0000000000');
  expect(text).toContain('www.example.com');
  expect(text).toContain('AN0000EJEMPLO');
  expect(text).toContain('B12345678');
  expect(text).toContain(lang === 'es' ? 'Vencimiento:' : 'Due date:');
  expect(text).toContain(lang === 'es' ? 'Datos registrales:' : 'Registry:');
  expect(text).toContain(REGISTRY);
  expect(text).toContain(lang === 'es' ? 'BASE IMPONIBLE' : 'TAXABLE AMOUNT');
  expect(text).toContain(lang === 'es' ? 'IVA 21%' : 'VAT 21%');
  expect(text).not.toContain('Nota interna');
  expect(text).not.toContain('No imprimir');
}

describe('facturas y albaranes de un largo normal caben en un A4', () => {
  it('la simplificada CVPO de 15 líneas, en español y en inglés, cabe en una hoja con el pie legal', async () => {
    for (const lang of ['es', 'en'] as const) {
      const bytes = await renderInvoicePdf(invoice({ lines: 15, type: 'F2' }), lang);
      expect(await pageCount(bytes)).toBe(1);
      const text = extractPdfText(bytes);
      expect(text).toContain(lang === 'es' ? 'FACTURA SIMPLIFICADA #CS26-0004' : 'SIMPLIFIED INVOICE #CS26-0004');
      expect(text).toContain(lang === 'es' ? 'Pág. 1 de 1' : 'Page 1 of 1');
      expectLegalFooter(text, lang);
      expect(text).toContain(lang === 'es' ? 'LOTE: L25-T15' : 'LOT: L25-T15');
    }
  });

  it('la factura completa de 15 líneas cabe en una hoja, también con envío y referencias', async () => {
    for (const lang of ['es', 'en'] as const) {
      const plain = await renderInvoicePdf(invoice({ lines: 15, type: 'F1' }), lang);
      expect(await pageCount(plain)).toBe(1);
      expectLegalFooter(extractPdfText(plain), lang);

      const shipped = await renderInvoicePdf(invoice({
        lines: 15,
        type: 'F1',
        ship: true,
        refs: true,
        delivery: true,
      }), lang);
      expect(await pageCount(shipped)).toBe(1);
      const text = extractPdfText(shipped);
      expectLegalFooter(text, lang);
      expect(text).toContain(lang === 'es' ? 'Dirección de envío' : 'Shipping address');
      expect(text).toContain('PEDIDO 0001');
      expect(text).toContain(lang === 'es' ? 'Albarán:' : 'Delivery note:');
      expect(text).toContain('A26-0007');
    }
    const po = await renderInvoicePdf(invoice({ lines: 15, type: 'F1', variant: 'po' }), 'es');
    expect(await pageCount(po)).toBe(1);
  });

  it('unas pocas líneas de CVPO ya no abren una segunda hoja para el pie', async () => {
    for (const lines of [2, 6]) {
      const bytes = await renderInvoicePdf(invoice({ lines, type: 'F2' }), 'es');
      expect(await pageCount(bytes)).toBe(1);
      expect(extractPdfText(bytes)).toContain('IBAN ES00 0000 0000 00 0000000000');
    }
  });

  it('el albarán de 15 líneas cabe en una hoja, en español y en inglés', async () => {
    for (const lang of ['es', 'en'] as const) {
      const bytes = await renderDocumentPdfStrict(delivery(15, lang));
      expect(await pageCount(bytes)).toBe(1);
      const text = extractPdfText(bytes);
      expect(text).toContain(lang === 'es' ? 'ALBARÁN #A26-0015' : 'DELIVERY NOTE #A26-0015');
      expect(text).toContain('IBAN ES00 0000 0000 00 0000000000');
      expect(text).toContain('www.example.com');
      expect(text).toContain('AN0000EJEMPLO');
      expect(text).toContain(lang === 'es' ? 'Albarán de entrega' : 'Delivery note. This is not an invoice.');
      expect(text).toContain(lang === 'es' ? 'LOTE: L25-15' : 'LOT: L25-15');
    }
  });

  it('una nota interna, por larga que sea, no se imprime ni cambia el PDF', async () => {
    const quiet = invoice({ lines: 6, type: 'F2', notes: null });
    const noisy = invoice({
      lines: 6,
      type: 'F2',
      notes: 'Nota interna de almacén.\n'.repeat(40) + 'UUID 019a0000-0000-7000-8000-000000000105',
      customerNote: 'Obsequio copa',
    });
    const plain = await renderInvoicePdf(quiet, 'es');
    const withNote = await renderInvoicePdf({ ...noisy, customerNote: null }, 'es');
    expect(Buffer.compare(plain, withNote)).toBe(0);
    const shown = extractPdfText(await renderInvoicePdf(noisy, 'es'));
    expect(shown).toContain('Obsequio copa');
    expect(shown).not.toContain('Nota interna');
    expect(shown).not.toContain('UUID');
  });

  it('un documento largo pagina y deja vencimiento, IBAN y registro en la última hoja', async () => {
    const bytes = await renderInvoicePdf(invoice({ lines: 40, type: 'F1', ship: true, refs: true }), 'es');
    const pages = extractPdfPages(bytes);
    expect(pages.length).toBeGreaterThan(1);
    const last = pages[pages.length - 1] ?? '';
    expect(pages[0]).not.toContain('IBAN');
    expect(pages[0]).not.toContain('Datos registrales');
    expect(pages[0]).not.toContain('Vencimiento:');
    expect(last).toContain('IBAN ES00 0000 0000 00 0000000000');
    expect(last).toContain('Datos registrales:');
    expect(last).toContain('Vencimiento:');
    expect(last).toContain('www.example.com');
    expect(last).toContain('AN0000EJEMPLO');
    expect(last).toContain('BASE IMPONIBLE');
    expect(pages[1]).toContain('(continuación)');
    expect(pages[0]).toContain('Pág. 1 de');
    expect(last).toContain(`Pág. ${pages.length} de ${pages.length}`);
  });
});
