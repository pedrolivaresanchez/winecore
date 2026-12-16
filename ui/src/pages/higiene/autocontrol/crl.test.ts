import { describe, expect, it } from 'bun:test'
import { crlPayload, crlWarning } from './crl'

describe('cloro residual', () => {
  it('avisa fuera de 0,2–1,0 y acepta la coma', () => {
    expect(crlWarning('0,5')).toBeNull()
    expect(crlWarning('0.2')).toBeNull()
    expect(crlWarning('1')).toBeNull()
    expect(crlWarning('0,1')).toBe('Fuera de 0,2–1,0 mg/l')
    expect(crlWarning('1.5')).toBe('Fuera de 0,2–1,0 mg/l')
    expect(crlWarning('')).toBeNull()
  })

  it('prepara el número que guarda la API', () => {
    expect(crlPayload('0,5')).toBe('0.5')
    expect(crlPayload('0.500')).toBe('0.500')
    expect(crlPayload('0,5000')).toBeNull()
  })
})
