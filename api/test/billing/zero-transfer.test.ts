import { describe, expect, it } from 'bun:test';
import {
  CVPO_TAX_ID,
  allowsZeroInvoice,
  canonicalTaxId,
  showsZeroTransfer,
  type ZeroInvoiceParty,
} from '../../src/core/billing/zero-transfer';

const cvpo: ZeroInvoiceParty = {
  issuerCode: 'PO',
  taxIds: [CVPO_TAX_ID],
  isIntercompany: false,
  internalCustomer: false,
};

describe('traspaso a cero de P.O a CVPO', () => {
  it('reconoce el NIF de CVPO con prefijo y separadores', () => {
    expect(canonicalTaxId('b97749790')).toBe(CVPO_TAX_ID);
    expect(canonicalTaxId('ESB97749790')).toBe(CVPO_TAX_ID);
    expect(canonicalTaxId('ES-B97749790')).toBe(CVPO_TAX_ID);
    expect(canonicalTaxId('B 97749790')).toBe(CVPO_TAX_ID);
    expect(allowsZeroInvoice({ ...cvpo, taxIds: ['ES-B97749790'] })).toBe(true);
  });

  it('deja pasar el cero solo si emite P.O y el cliente es CVPO', () => {
    expect(allowsZeroInvoice(cvpo)).toBe(true);
    expect(allowsZeroInvoice({ ...cvpo, isIntercompany: true, taxIds: ['B12345674'] })).toBe(true);
    expect(allowsZeroInvoice({ ...cvpo, internalCustomer: true, taxIds: ['B00000000'] })).toBe(true);
    expect(allowsZeroInvoice({ ...cvpo, issuerCode: 'CVPO' })).toBe(false);
    expect(allowsZeroInvoice({ ...cvpo, isIntercompany: true, issuerCode: 'CVPO', taxIds: [] })).toBe(false);
    expect(allowsZeroInvoice({ ...cvpo, taxIds: ['B12345674'] })).toBe(false);
    expect(allowsZeroInvoice({ ...cvpo, taxIds: [null, ''] })).toBe(false);
  });

  it('marca el rótulo solo cuando el total es cero', () => {
    expect(showsZeroTransfer({ ...cvpo, total: '0.00', marked: false })).toBe(true);
    expect(showsZeroTransfer({ ...cvpo, total: '0', marked: false })).toBe(true);
    expect(showsZeroTransfer({ ...cvpo, total: '10.00', marked: true })).toBe(false);
    expect(showsZeroTransfer({
      issuerCode: 'PO',
      taxIds: ['B12345674'],
      isIntercompany: false,
      internalCustomer: false,
      total: '0.00',
      marked: true,
    })).toBe(true);
    expect(showsZeroTransfer({
      issuerCode: 'CVPO',
      taxIds: [CVPO_TAX_ID],
      isIntercompany: true,
      internalCustomer: true,
      total: '0.00',
      marked: true,
    })).toBe(false);
  });
});
