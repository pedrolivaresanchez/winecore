import { describe, expect, it } from 'bun:test';
import { vintageCorrectionOpen } from '../../src/core/catalog/vintage-correction';

describe('ventana de corrección de la añada (fecha de Madrid)', () => {
  it('incluye el 31-12-2026 hasta el final del día en Madrid', () => {
    expect(vintageCorrectionOpen(new Date('2026-12-31T23:30:00+01:00'))).toBe(true);
    expect(vintageCorrectionOpen(new Date('2026-12-31T22:30:00Z'))).toBe(true);
  });

  it('el 31-12-2026 a las 23:30 UTC ya es el 1-1-2027 en Madrid', () => {
    expect(vintageCorrectionOpen(new Date('2026-12-31T23:30:00Z'))).toBe(false);
  });

  it('desde el 1-1-2027 está cerrada', () => {
    expect(vintageCorrectionOpen(new Date('2027-01-01T00:00:00+01:00'))).toBe(false);
    expect(vintageCorrectionOpen(new Date('2026-12-09T19:00:00+01:00'))).toBe(true);
  });
});
