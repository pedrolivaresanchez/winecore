import { money } from '../money';
import { normalizeTaxId } from '../party/taxId';

/** NIF de C.VINOS P.O. (CVPO). El traspaso a 0 € solo se admite hacia este cliente. */
export const CVPO_TAX_ID = 'B97749790';

/** Rótulo del justificante. Español en la ficha y en el PDF; inglés en el PDF en inglés. */
export const ZERO_TRANSFER_LABEL = {
  es: 'Traspaso sin cargo',
  en: 'Intercompany 0 €',
} as const;

export interface ZeroInvoiceParty {
  issuerCode: string;
  taxIds: readonly (string | null | undefined)[];
  /** billing.invoice.is_intercompany, la marca de la liquidación P.O → CVPO. */
  isIntercompany: boolean;
  /** party.contact.legacy_refs.internal, el contacto comprador de CVPO. */
  internalCustomer: boolean;
}

/**
 * P.O puede emitir a 0 € solo si el cliente es CVPO: por el NIF B97749790,
 * por la factura marcada intercompañía, o por el contacto interno de CVPO.
 * Cualquier otro emisor o cliente sigue bloqueado con WC_INV_TOTAL_ZERO.
 */
export function allowsZeroInvoice(party: ZeroInvoiceParty): boolean {
  if (party.issuerCode !== 'PO') return false;
  if (party.isIntercompany || party.internalCustomer) return true;
  return party.taxIds.some((taxId) => canonicalTaxId(taxId) === CVPO_TAX_ID);
}

/** La factura ya emitida quedó marcada en legacy_refs. El rótulo no depende de que el contacto siga igual. */
export function showsZeroTransfer(input: ZeroInvoiceParty & {
  total: string | null | undefined;
  marked: boolean;
}): boolean {
  if (!isZeroMoney(input.total)) return false;
  if (input.issuerCode === 'PO' && input.marked) return true;
  return allowsZeroInvoice(input);
}

export function canonicalTaxId(value: string | null | undefined): string | null {
  if (value == null || value.trim() === '') return null;
  return normalizeTaxId(value).normalized;
}

export function snapshotTaxId(snapshot: Record<string, unknown> | null | undefined): string | null {
  const value = snapshot?.tax_id ?? snapshot?.taxId;
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

export function isZeroMoney(value: string | null | undefined): boolean {
  if (value == null || value.trim() === '') return false;
  try {
    return money.fromString(value).isZero();
  } catch {
    return false;
  }
}
