/**
 * Routes of the web app that have no MCP tool, and why. Every other `/v1` route must be
 * the `routes` of some tool: `test/mcp/route-parity.test.ts` fails otherwise.
 */
const SIGN_IN = "Acceso y credenciales de la persona (passkeys, TOTP, verificación reforzada): solo en la app, con su dispositivo.";
const MACHINE_KEYS = "Credenciales de máquina: un cliente MCP no crea, rota ni revoca tokens ni cambia alcances, tampoco los suyos.";
const ASSISTANT = "Es el chat de la propia app; por MCP se usan directamente las herramientas que él usa.";
const SECURITY = "Control de seguridad de las aprobaciones: un cliente MCP no puede rebajarlo. Se lee con approvals_settings_get y approvals_policies_list.";
const PEOPLE = "Alta y cambios de personas y roles: la API exige una passkey reciente del propietario (WC_STEP_UP_REQUIRED), que no existe por MCP.";

export const NOT_IN_MCP: Readonly<Record<string, string>> = {
  "GET /v1/auth/credentials": SIGN_IN,
  "POST /v1/invoices/:id/never-issued": "Corrección puntual del histórico de Holded, solo para propietario o admin; no se expone a agentes.",
  "POST /v1/invoices/holded/sync-paid": "Puesta al día de una sola vez de cobros de Holded, solo para propietario o admin; no se expone a agentes.",
  "PATCH /v1/auth/credentials/:id": SIGN_IN,
  "POST /v1/auth/credentials/:id/revoke": SIGN_IN,
  "POST /v1/auth/passkeys/registration/options": SIGN_IN,
  "POST /v1/auth/passkeys/registration/verify": SIGN_IN,
  "POST /v1/auth/step-up/options": SIGN_IN,
  "POST /v1/auth/step-up/verify": SIGN_IN,
  "POST /v1/auth/totp/confirm": SIGN_IN,
  "POST /v1/auth/totp/enroll": SIGN_IN,
  "GET /v1/mcp/clients": MACHINE_KEYS,
  "POST /v1/mcp/clients": MACHINE_KEYS,
  "POST /v1/mcp/clients/:id/rotate": MACHINE_KEYS,
  "POST /v1/mcp/clients/:id/revoke": MACHINE_KEYS,
  "GET /v1/assistant/status": ASSISTANT,
  "POST /v1/assistant/chat": ASSISTANT,
  "PUT /v1/approval-settings": SECURITY,
  "PUT /v1/approval-policies/:kind": SECURITY,
  "POST /v1/users": PEOPLE,
  "PATCH /v1/users/:id": PEOPLE,
  "GET /v1/stock/unlabeled": "Botellas sin etiquetar del mapa (jaulón y nicho). El libro físico no las separa; el etiquetado las lee aquí.",
  "GET /v1/sales-documents/export": "Excel y PDF del listado filtrado, para la pantalla. El agente lista los mismos documentos y sus totales en JSON.",
  "GET /v1/sales-orders/export": "Excel y PDF del listado filtrado de pedidos, para la pantalla. El agente lista los pedidos y sus totales en JSON.",
  "PATCH /v1/lots/:code": "Pedro corrige código y producto del lote en la ficha. Si no se envía product_id, el vino del lote queda vacío. La añada, sola, se corrige con PATCH /v1/lots/:code/vintage hasta el 31-12-2026.",
  "PATCH /v1/stock/bottled-placements/:id": "Pedro corrige un nicho, jaulón, caja o palet en el mapa. El ajuste de cantidad va al libro físico y no a SILICIE.",
};
