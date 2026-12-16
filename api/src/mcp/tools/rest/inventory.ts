import { z } from "zod";

import type { AnyTool } from "../../registry";
import { defineRestRead, defineRestWrite, restCall } from "../../rest";

const id = z.guid();
const code = z.string().regex(/^[A-Z0-9-]{2,20}$/);
const instant = z.string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/)
  .describe("Instante con zona horaria, p. ej. 2026-10-31T18:00:00+01:00");
const dayOrInstant = z.string()
  .regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2}))?$/)
  .describe("Día (AAAA-MM-DD) o instante con zona horaria");
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("AAAA-MM-DD");
const entity = z.string().min(1).max(40).describe("Sociedad: PO, CVPO o su id");
const cursor = z.string().max(500).optional();

const STATES = ["grape", "must", "wine", "packaged_unlabeled", "packaged_labeled", "goods"] as const;
const COUNT_STATES = ["must", "wine", "packaged_unlabeled", "packaged_labeled", "goods"] as const;
const PACKAGED_STATES = ["packaged_unlabeled", "packaged_labeled"] as const;
const COUNT_METHODS = ["dipstick", "flowmeter", "level_gauge", "unit_count", "weight", "estimate"] as const;
const COUNT_KINDS = ["opening", "periodic", "inspection", "spot"] as const;
const LOCATION_KINDS = [
  "cellar", "cellar_shop", "own_warehouse", "third_party_warehouse", "forwarder", "in_transit", "customer_virtual",
] as const;
const MOVE_TYPES = [
  "opening", "cellar_in", "cellar_out", "loss", "delivery_out", "transfer_in", "return_in", "ownership_out",
  "ownership_in", "purchase_in", "count_adjust_in", "count_adjust_out", "reversal", "production", "bulk_receipt",
  "packaging_out_bulk", "packaging_in_packaged", "destruction", "exit_domestic", "exit_export", "exit_intra_eu",
  "exit_canary", "ledger_change_out", "ledger_change_in", "regularization_in", "regularization_out",
] as const;

const stateDescription = "grape uva, must mosto, wine vino a granel, packaged_unlabeled embotellado sin etiquetar, packaged_labeled embotellado y etiquetado, goods mercancía y materiales";

const countLine = z.object({
  id: id.optional().describe("Id de una línea ya guardada (sale en inventory_count_get)"),
  location_id: id,
  vessel_id: id.nullable().optional().describe("Depósito, si el granel está en uno"),
  owner_entity_id: entity,
  lot_id: id.nullable().optional(),
  product_id: id.nullable().optional(),
  product_state: z.enum(COUNT_STATES).describe(stateDescription),
  counted_qty_units: z.number().int().min(0).nullable().optional().describe("Unidades contadas; 0 en granel"),
  counted_volume_ml: z.number().int().min(0).nullable().optional().describe("Volumen contado en mililitros"),
  method: z.enum(COUNT_METHODS).nullable().optional().describe("Obligatorio si hay recuento: varilla, caudalímetro, nivel, conteo, peso o estimación"),
  difference_reason: z.string().max(500).nullable().optional().describe("Motivo si lo contado no coincide con el libro"),
  photo_attachment_id: id.nullable().optional(),
}).strict();

const locationSchema = {
  name: z.string().min(1).max(120),
  kind: z.enum(LOCATION_KINDS).describe("third_party_warehouse y forwarder exigen el contacto del operador; in_transit y customer_virtual son virtuales"),
  tax_warehouse_id: id.describe("Depósito fiscal (inventory_tax_warehouses_list)"),
  operator_contact_id: id.describe("Contacto del operador logístico"),
  controlling_entity_id: id.describe("Sociedad que controla la ubicación"),
  address: z.record(z.string(), z.unknown()).describe("Dirección: line1, postal_code, city, province, country_code…"),
  is_virtual: z.boolean(),
};

const countLink = (input: { id: string }) => `/stock/aforos/${input.id}`;

function countLabel(current: unknown): string {
  if (typeof current !== "object" || current === null) return "";
  const number = (current as { number?: unknown }).number;
  return typeof number === "string" && number !== "" ? ` ${number}` : "";
}

export const inventoryRestTools: readonly AnyTool[] = [
  defineRestRead({
    name: "inventory_stock_balances_list",
    module: "inventory",
    scope: "inventory.read",
    title: "Existencias físicas",
    description: "Saldos del libro físico a una fecha por ubicación, depósito, propietario, lote, producto y estado, como la pantalla de Stock. Paginada con next_cursor.",
    input: z.object({
      at: dayOrInstant.optional().describe("Día o instante; por defecto, ahora"),
      location_id: id.optional(),
      vessel_id: id.optional(),
      owner: entity.optional(),
      product_id: id.optional(),
      lot_id: id.optional(),
      state: z.enum(STATES).optional().describe(stateDescription),
      limit: z.number().int().min(1).max(1000).optional(),
      cursor,
    }).strict(),
    route: "GET /v1/stock/balances",
    web: () => "/stock",
  }),
  defineRestRead({
    name: "inventory_fiscal_balances_list",
    module: "inventory",
    scope: "inventory.read",
    title: "Existencias fiscales",
    description: "Saldos del libro fiscal (SILICIE) a una fecha por depósito fiscal, clase de producto y clave. Paginada con next_cursor.",
    input: z.object({
      at: dayOrInstant.optional().describe("Día o instante; por defecto, ahora"),
      tax_warehouse_id: id.optional(),
      product_id: id.optional(),
      lot_id: id.optional(),
      limit: z.number().int().min(1).max(1000).optional(),
      cursor,
    }).strict(),
    route: "GET /v1/stock/fiscal-balances",
    web: () => "/stock",
  }),
  defineRestRead({
    name: "inventory_inspection_report_get",
    module: "inventory",
    scope: "inventory.read",
    title: "Informe de existencias para inspección",
    description: "El informe de existencias a una fecha que se enseña a un inspector, con totales de granel, embotellado y mercancía y su huella. En JSON, o el CSV o la página imprimible como texto.",
    input: z.object({
      at: dayOrInstant.optional().describe("Día o instante; por defecto, ahora"),
      location_id: id.optional(),
      owner: entity.optional(),
      product_id: id.optional(),
      lot_id: id.optional(),
      state: z.enum(STATES).optional().describe(stateDescription),
      format: z.enum(["json", "csv", "html"]).optional(),
    }).strict(),
    route: "GET /v1/stock/inspection-report",
    web: () => "/stock/informe",
  }),
  defineRestRead({
    name: "inventory_stock_moves_list",
    module: "inventory",
    scope: "inventory.read",
    title: "Movimientos de stock",
    description: "Los movimientos del libro físico o del fiscal con los filtros de la pantalla Movimientos; format csv devuelve el fichero (acota el periodo). Ubicación, depósito y propietario solo filtran el físico.",
    input: z.object({
      book: z.enum(["physical", "fiscal"]),
      from: day.optional(),
      to: day.optional(),
      move_type: z.enum(MOVE_TYPES).optional().describe("Cada libro admite sus propios tipos"),
      lot_id: id.optional(),
      product_id: id.optional(),
      location_id: id.optional(),
      vessel_id: id.optional(),
      owner: entity.optional(),
      source: z.string().max(80).optional().describe("Id del documento de origen o su tabla, p. ej. sales.delivery_note"),
      silicie_entry_id: id.optional(),
      limit: z.number().int().min(1).max(200).optional(),
      cursor,
      format: z.enum(["json", "csv"]).optional(),
    }).strict(),
    route: "GET /v1/stock/moves",
    web: (input) => (input.book === "fiscal" ? "/stock/movimientos?book=fiscal" : "/stock/movimientos"),
  }),
  defineRestRead({
    name: "inventory_counts_list",
    module: "inventory",
    scope: "inventory.read",
    title: "Aforos",
    description: "Los aforos (recuentos de existencias), del más reciente al más antiguo, con su estado y cuántas líneas tienen diferencias.",
    input: z.object({
      legal_entity_id: id.optional().describe("Solo los de esa sociedad"),
      limit: z.number().int().min(1).max(200).optional(),
      cursor: id.optional().describe("next_cursor de la página anterior"),
    }).strict(),
    route: "GET /v1/inventory-counts",
    web: () => "/stock/aforos",
  }),
  defineRestRead({
    name: "inventory_count_get",
    module: "inventory",
    scope: "inventory.read",
    title: "Ficha del aforo",
    description: "El aforo con todas sus líneas: lo que dice el libro, lo contado, el método y el motivo de cada diferencia, con el id de cada línea.",
    input: z.object({ id }).strict(),
    route: "GET /v1/inventory-counts/:id",
    web: countLink,
  }),
  defineRestWrite({
    name: "inventory_count_create",
    module: "inventory",
    scope: "inventory.count",
    title: "Abrir aforo",
    description: "Abre un aforo en las ubicaciones indicadas: crea una línea por cada existencia que dice el libro a esa fecha, para ir anotando lo contado.",
    input: z.object({
      legal_entity_id: entity,
      counted_at: instant.describe("Momento del recuento, con zona horaria"),
      kind: z.enum(COUNT_KINDS).describe("opening apertura, periodic periódico, inspection inspección, spot puntual"),
      location_ids: z.array(id).min(1).describe("Ubicaciones que se cuentan (inventory_locations_list)"),
      notes: z.string().max(2000).nullable().optional(),
    }).strict(),
    route: "POST /v1/inventory-counts",
    summary: (input) => `Abrir un aforo (${input.kind}) a ${input.counted_at} en ${input.location_ids.length} ubicación(es). ¿Confirmas?`,
    web: (_input, body) => {
      const created = typeof body === "object" && body !== null ? (body as { id?: unknown }).id : null;
      return typeof created === "string" ? `/stock/aforos/${created}` : "/stock/aforos";
    },
  }),
  defineRestWrite({
    name: "inventory_count_lines_save",
    module: "inventory",
    scope: "inventory.count",
    title: "Anotar lo contado en el aforo",
    description: "Guarda lo contado en líneas del aforo (cada una se reconoce por su id o por ubicación, depósito, propietario, lote, producto y estado; si no existe se añade). Las líneas que no mandes se quedan como están.",
    input: z.object({ id, lines: z.array(countLine).min(1).max(500) }).strict(),
    route: "PUT /v1/inventory-counts/:id/lines",
    current: { route: "GET /v1/inventory-counts/:id" },
    summary: (input, current) => `Guardar ${input.lines.length} línea(s) en el aforo${countLabel(current)}. ¿Confirmas?`,
    web: countLink,
  }),
  defineRestWrite({
    name: "inventory_count_holder_line_add",
    module: "inventory",
    scope: "cellar.operate",
    title: "Contar un nicho o jaulón en el aforo",
    description: "Añade al aforo las botellas contadas en un nicho o jaulón (indica holder_code o holder_id, no los dos); el volumen se calcula con el formato.",
    input: z.object({
      id,
      holder_code: code.optional().describe("Código del nicho o jaulón"),
      holder_id: id.optional(),
      owner_entity_id: id.describe("Id de la sociedad propietaria"),
      lot_id: id,
      product_id: id,
      product_state: z.enum(PACKAGED_STATES).describe("El jaulón solo guarda embotellado sin etiquetar"),
      counted_qty_units: z.number().int().min(0).describe("Botellas contadas"),
    }).strict(),
    route: "POST /v1/inventory-counts/:id/holder-lines",
    current: { route: "GET /v1/inventory-counts/:id" },
    summary: (input, current) => `Anotar ${input.counted_qty_units} botellas de ${input.holder_code ?? "el soporte"} en el aforo${countLabel(current)}. ¿Confirmas?`,
    web: countLink,
  }),
  defineRestWrite({
    name: "inventory_count_close",
    module: "inventory",
    scope: "inventory.count",
    title: "Cerrar el recuento del aforo",
    description: "Cierra el recuento: todas las líneas deben estar contadas y cada diferencia con su motivo. Pasa a revisión con las diferencias calculadas y ya no admite cambios.",
    input: z.object({ id }).strict(),
    route: "POST /v1/inventory-counts/:id/close",
    current: { route: "GET /v1/inventory-counts/:id" },
    summary: (_input, current) => `Cerrar el recuento del aforo${countLabel(current)}: ya no se podrán cambiar las líneas y pasará a revisión con sus diferencias. ¿Confirmas?`,
    web: countLink,
  }),
  defineRestWrite({
    name: "inventory_count_posting_request",
    module: "inventory",
    scope: "inventory.count",
    title: "Pedir la contabilización del aforo",
    description: "Pide la aprobación para contabilizar un aforo en revisión. Al aprobarse se regularizan las existencias físicas y, si el plan las trae, las fiscales; hasta entonces no cambia nada. Si quedó aprobada sin contabilizar, inventory_count_post la contabiliza.",
    input: z.object({ id }).strict(),
    route: "POST /v1/inventory-counts/:id/post-request",
    current: { route: "GET /v1/inventory-counts/:id" },
    summary: (_input, current) => `Pedir la aprobación para contabilizar el aforo${countLabel(current)}: al aprobarse se ajustan las existencias físicas y fiscales con sus diferencias. ¿Confirmas?`,
    web: countLink,
  }),
  defineRestWrite({
    name: "inventory_count_post",
    module: "inventory",
    scope: "inventory.count",
    title: "Contabilizar el aforo",
    description: "Contabiliza un aforo cuya aprobación de ajuste ya está aprobada. Escribe los movimientos físicos y, si el plan los trae, los fiscales, exactamente una vez, y deja el aforo contabilizado. Si ya está contabilizado, devuelve esos movimientos sin repetirlos. Un aforo que no está aprobado no se contabiliza.",
    input: z.object({ id }).strict(),
    route: "POST /v1/inventory-counts/:id/post",
    current: { route: "GET /v1/inventory-counts/:id" },
    summary: (_input, current) => {
      const status = typeof current === "object" && current !== null ? (current as { status?: unknown }).status : null;
      if (status === "posted") {
        return `El aforo${countLabel(current)} ya está contabilizado: no se volverá a mover el stock. ¿Confirmas?`;
      }
      return `Contabilizar el aforo${countLabel(current)}: registra una sola vez los ajustes físicos y fiscales ya aprobados. ¿Confirmas?`;
    },
    web: countLink,
  }),
  defineRestRead({
    name: "inventory_holder_stock_list",
    module: "inventory",
    scope: "cellar.read",
    title: "Botellas en nichos y jaulones",
    description: "Las botellas guardadas en cada nicho o jaulón, por lote, producto y estado.",
    input: z.object({
      location_id: id.optional(),
      holder_id: id.optional(),
      holder: code.optional().describe("Código del nicho o jaulón"),
      state: z.enum(PACKAGED_STATES).optional(),
      kind: z.enum(["nicho", "jaulon"]).optional(),
      limit: z.number().int().min(1).max(100).optional(),
    }).strict(),
    route: "GET /v1/holder-stock",
    web: () => "/bodega/contenedores",
  }),
  defineRestRead({
    name: "inventory_locations_list",
    module: "inventory",
    scope: "cellar.read",
    title: "Ubicaciones",
    description: "Las ubicaciones donde hay existencias (bodega, tienda, almacenes propios o de terceros, tránsito…), con su depósito fiscal y la sociedad que las controla.",
    input: z.object({
      kind: z.enum(LOCATION_KINDS).optional(),
      is_active: z.boolean().optional().describe("true solo las activas, false solo las archivadas; sin indicarlo salen todas"),
      limit: z.number().int().min(1).max(100).optional(),
      cursor: code.optional().describe("next_cursor de la página anterior"),
    }).strict(),
    route: "GET /v1/locations",
  }),
  defineRestRead({
    name: "inventory_location_get",
    module: "inventory",
    scope: "cellar.read",
    title: "Ficha de la ubicación",
    description: "Una ubicación por su código, con su id, tipo, depósito fiscal, operador, sociedad y dirección.",
    input: z.object({ code }).strict(),
    route: "GET /v1/locations/:code",
  }),
  defineRestWrite({
    name: "inventory_location_create",
    module: "inventory",
    scope: "cellar.manage",
    title: "Crear ubicación",
    description: "Da de alta una ubicación de existencias. Un almacén de un operador logístico necesita el contacto del operador.",
    input: z.object({
      code: code.describe("Código en mayúsculas, dígitos o guion; no se cambia después"),
      name: locationSchema.name,
      kind: locationSchema.kind,
      controlling_entity_id: locationSchema.controlling_entity_id,
      tax_warehouse_id: locationSchema.tax_warehouse_id.nullable().optional(),
      operator_contact_id: locationSchema.operator_contact_id.nullable().optional(),
      address: locationSchema.address.nullable().optional(),
      is_virtual: locationSchema.is_virtual.optional(),
    }).strict(),
    route: "POST /v1/locations",
    summary: (input) => `Crear la ubicación ${input.code} · ${input.name}. ¿Confirmas?`,
  }),
  defineRestWrite({
    name: "inventory_location_update",
    module: "inventory",
    scope: "cellar.manage",
    title: "Editar ubicación",
    description: "Cambia datos de la ubicación; solo hace falta mandar lo que cambia (null quita el depósito fiscal, el operador o la dirección). El código no se cambia.",
    input: z.object({
      code,
      changes: z.object({
        name: locationSchema.name.optional(),
        kind: locationSchema.kind.optional(),
        controlling_entity_id: locationSchema.controlling_entity_id.optional(),
        tax_warehouse_id: locationSchema.tax_warehouse_id.nullable().optional(),
        operator_contact_id: locationSchema.operator_contact_id.nullable().optional(),
        address: locationSchema.address.nullable().optional(),
        is_virtual: locationSchema.is_virtual.optional(),
        is_active: z.boolean().optional().describe("false la archiva (sin recipientes ni existencias)"),
      }).strict(),
    }).strict(),
    route: "PATCH /v1/locations/:code",
    current: { route: "GET /v1/locations/:code" },
    send: (input) => input.changes,
    summary: (input) => input.changes.is_active === false
      ? `Archivar la ubicación ${input.code}: deja de salir en los selectores; su historial se conserva. ¿Confirmas?`
      : `Editar ubicación: ${input.code}. ¿Confirmas?`,
  }),
  defineRestWrite({
    name: "inventory_location_archive",
    module: "inventory",
    scope: "cellar.manage",
    title: "Archivar ubicación",
    description: "Archiva una ubicación que ya no tiene recipientes en servicio ni existencias; deja de salir en los selectores y su historial se conserva.",
    input: z.object({ code, reason: z.string().max(500).optional().describe("Motivo, queda en la auditoría") }).strict(),
    route: "POST /v1/locations/:code/archive",
    current: { route: "GET /v1/locations/:code" },
    summary: (input) => `Archivar la ubicación ${input.code}: deja de salir en los selectores; su historial se conserva. ¿Confirmas?`,
  }),
  defineRestRead({
    name: "inventory_tax_warehouses_list",
    module: "inventory",
    scope: "regulatory.read",
    title: "Depósitos fiscales",
    description: "Los depósitos fiscales (almacenes de impuestos especiales) de las sociedades que la persona puede ver; el CAE completo solo lo ve el propietario.",
    input: z.object({ entity: id.optional().describe("Solo los de esa sociedad (id)") }).strict(),
    route: "GET /v1/tax-warehouses",
  }),
  defineRestRead({
    name: "inventory_materials_stock_list",
    module: "inventory",
    scope: "cellar.read",
    title: "Existencias de materiales de envasado",
    description: "Cuántas unidades de cada material de envasado (corchos, cápsulas, etiquetas, cajas…) hay en cada ubicación a una fecha.",
    input: z.object({
      at: dayOrInstant,
      product_id: id.optional(),
      location_id: id.optional(),
      owner: entity.optional(),
    }).strict(),
    route: "GET /v1/materials/stock",
    web: () => "/stock",
  }),
  defineRestWrite({
    name: "inventory_material_receipt_create",
    module: "inventory",
    scope: "cellar.operate",
    title: "Registrar entrada de material",
    description: "Anota la llegada de unidades de un material de envasado a una ubicación (sube su stock). La fecha no puede ser futura ni de un periodo cerrado.",
    input: z.object({
      product_id: id.describe("Producto de tipo packaging_material"),
      location_id: id,
      owner_entity_id: id.nullable().optional().describe("Sociedad propietaria; por defecto la que controla la ubicación"),
      qty_units: z.number().int().min(1).max(1_000_000_000),
      occurred_at: instant,
    }).strict(),
    route: "POST /v1/materials/receipts",
    summary: (input) => `Registrar la entrada de ${input.qty_units} unidades de material con fecha ${input.occurred_at}. ¿Confirmas?`,
    web: () => "/stock",
  }),
  defineRestRead({
    name: "inventory_stock_adjust_reconciliation_list",
    module: "inventory",
    scope: "inventory.read",
    title: "Ajustes por conciliar",
    description: "Ajustes de existencias cuyo efecto en el libro fiscal interno se omitió o dejó el saldo en negativo. Hay que conciliarlos con SILICIE y SISV. No envía nada a la Agencia Tributaria.",
    input: z.object({}).strict(),
    route: "GET /v1/stock/adjustments/reconciliation",
    web: () => "/stock",
  }),
  defineRestWrite({
    name: "inventory_stock_adjust",
    module: "inventory",
    scope: "inventory.count",
    title: "Ajustar existencias a mano",
    description: "Suma o resta unidades de un producto en una ubicación y se anota al momento en el libro físico. Si la ubicación está en un depósito fiscal y el vino está envasado, fiscal_mode auto (el defecto) regulariza solo ese producto en el libro fiscal interno; si esa regularización dejaría el saldo en negativo, el ajuste se hace igual pero solo en el físico y la vista previa avisa de que hay que conciliar con SILICIE y SISV. fiscal_mode physical_only no toca el libro fiscal. fiscal_mode post anota la regularización aunque el saldo quede negativo, con el mismo aviso. No envía nada a SILICIE, SISV ni AEAT. El motivo es obligatorio.",
    input: z.object({
      product_id: id,
      lot_id: id.nullable().optional().describe("Obligatorio si el producto exige lote"),
      location_id: id,
      owner_entity_id: entity.describe("Sociedad propietaria: PO, CVPO o su id"),
      qty_units: z.number().int().min(-1_000_000_000).max(1_000_000_000).refine((value) => value !== 0, "Distinto de cero").describe("Positivo entra, negativo sale"),
      reason: z.string().trim().min(3).max(500),
      occurred_at: dayOrInstant,
      fiscal_mode: z.enum(["auto", "physical_only", "post"]).optional()
        .describe("auto: si el libro fiscal quedaría en negativo, solo corrige el físico y avisa. physical_only: no toca el libro fiscal. post: anota la regularización aunque el saldo quede negativo. No envía nada a SILICIE, SISV ni AEAT."),
    }).strict(),
    route: "POST /v1/stock/adjustments",
    alsoCovers: ["POST /v1/stock/adjustments/preview"],
    summary: (input) => stockAdjustSummary(input, null),
    forewarn: async (ctx, input) => {
      const body = await restCall(ctx, { method: "POST", path: "/v1/stock/adjustments/preview", json: input });
      const record = body && typeof body === "object" ? body as Record<string, unknown> : {};
      const warnings = Array.isArray(record.warnings)
        ? record.warnings.filter((line): line is string => typeof line === "string" && line.trim() !== "")
        : [];
      return {
        warnings,
        detail: {
          fiscal_effect: record.fiscal_effect ?? null,
          needs_reconciliation: record.needs_reconciliation === true,
          fiscal_balance_ml: record.fiscal_balance_ml ?? null,
          fiscal_balance_after_ml: record.fiscal_balance_after_ml ?? null,
        },
        summary_es: stockAdjustSummary(input, warnings[0] ?? null),
      };
    },
    web: () => "/stock",
  }),
  defineRestWrite({
    name: "inventory_lot_register",
    module: "inventory",
    scope: "inventory.count",
    title: "Registrar un lote embotellado externo",
    description: "Da de alta un lote embotellado fuera de la bodega (por ejemplo, por un embotellador externo) para poder cargar después sus unidades con inventory_stock_adjust. Solo crea el lote, con origen legacy: no mueve stock, no toca el libro fiscal ni crea ninguna operación de bodega.",
    input: z.object({
      producer_entity_id: entity.describe("Sociedad del lote: PO, CVPO o su id"),
      code: z.string().trim().min(2).max(30).describe("Código del lote, p. ej. L013174"),
      wine_id: id.describe("Vino del catálogo (catalog_wines_list)"),
      vintage: z.number().int().min(1990).max(2100).nullable().optional().describe("Añada; vacía si el vino no la tiene"),
      is_organic: z.boolean().optional().describe("Ecológico; por defecto sí"),
      notes: z.string().trim().max(500).nullable().optional(),
    }).strict(),
    route: "POST /v1/stock/lots",
    summary: (input) => `Registrar el lote embotellado ${input.code} de ${input.producer_entity_id} sin mover stock ni tocar el libro fiscal. ¿Confirmas?`,
    web: () => "/bodega/lotes",
  }),
  defineRestRead({
    name: "inventory_stock_valuation_get",
    module: "inventory",
    scope: "inventory.read",
    title: "Valoración de existencias",
    description: "Valor del vino inmovilizado, sin IVA: envasado por almacén, referencia y lote (tarifa vigente; si no hay precio, la versión anterior más reciente; un precio fijado manda; sin ninguno queda sin precio), damajuanas y granel —depósitos y barricas— a euro por litro. Las lías y lo marcado sin valor valen 0. Agrupado por vino y por tipo de la ficha (tinto, blanco, naranja…), con subtotales.",
    input: z.object({
      list: z.enum(["distributor", "shop", "custom-horeca", "final"]).optional()
        .describe("distributor distribución, shop tienda, custom-horeca restaurante, final PVP. Por defecto, distribución."),
    }).strict(),
    route: "GET /v1/stock/valuation",
    alsoCovers: ["GET /v1/stock/valuation-settings"],
    web: (input) => `/stock/valoracion?tarifa=${input.list ?? "distributor"}`,
  }),
  defineRestWrite({
    name: "inventory_valuation_settings_update",
    module: "inventory",
    scope: "inventory.count",
    title: "Cambiar la valoración",
    description: "Guarda el euro por litro de damajuanas o granel, un precio de valoración por referencia (pisa la tarifa de esa lista; unit_price vacío lo quita) o marca un recipiente o un lote como sin valor. Devuelve la valoración recalculada.",
    input: z.object({
      list: z.enum(["distributor", "shop", "custom-horeca", "final"]).optional(),
      demijohn_eur_per_litre: z.string().regex(/^\d{1,6}([.,]\d{1,2})?$/).optional().describe("Euro por litro de damajuana, p. ej. 50,00"),
      bulk_eur_per_litre: z.string().regex(/^\d{1,6}([.,]\d{1,2})?$/).optional().describe("Euro por litro de granel, p. ej. 3,00"),
      bulk_wines: z.array(z.object({
        wine_id: id,
        eur_per_litre: z.string().regex(/^\d{1,6}([.,]\d{1,2})?$/),
      }).strict()).max(200).optional().describe("Sustituye los precios por litro de cada vino. Lista vacía los quita."),
      price: z.object({
        product_id: id,
        list: z.enum(["distributor", "shop", "custom-horeca", "final"]),
        unit_price: z.string().regex(/^\d{1,6}([.,]\d{1,2})?$/).nullable().describe("Base sin IVA. Null quita el precio fijado."),
      }).strict().optional(),
      worthless: z.object({
        subject: z.enum(["vessel", "lot"]),
        subject_key: z.string().min(2).max(40).describe("Código del recipiente (LIAS) o uuid del lote"),
        enabled: z.boolean(),
      }).strict().optional(),
    }).strict(),
    route: "PUT /v1/stock/valuation-settings",
    current: { route: "GET /v1/stock/valuation-settings" },
    send: (input) => {
      const body: Record<string, unknown> = {};
      if (input.list !== undefined) body.list = input.list;
      if (input.demijohn_eur_per_litre !== undefined) body.demijohn_eur_per_litre = input.demijohn_eur_per_litre;
      if (input.bulk_eur_per_litre !== undefined) body.bulk_eur_per_litre = input.bulk_eur_per_litre;
      if (input.bulk_wines !== undefined) body.bulk_wines = input.bulk_wines;
      if (input.price !== undefined) body.price = input.price;
      if (input.worthless !== undefined) body.worthless = input.worthless;
      return body;
    },
    summary: () => "Guardar el cambio en la valoración de existencias. ¿Confirmas?",
    web: (input) => `/stock/valoracion?tarifa=${input.list ?? input.price?.list ?? "distributor"}`,
  }),
  defineRestRead({
    name: "inventory_warehouses_get",
    module: "inventory",
    scope: "inventory.read",
    title: "Almacenes de envasado",
    description: "Mapa de la bodega y de TFRP: barricas, nichos, cajas, jaulones y palets, con botellas, litros y el desfase de palets facturados.",
    input: z.object({}).strict(),
    route: "GET /v1/stock/warehouses",
    web: () => "/stock/almacenes",
  }),
  defineRestWrite({
    name: "inventory_bottled_dispose",
    module: "inventory",
    scope: "inventory.count",
    title: "Dar de baja botellas",
    description: "Registra la baja o merma de botellas de un hueco (caja, nicho, jaulón o palet). Hace falta el motivo. No crea una tarifa ni vende el vino.",
    input: z.object({
      id: id.describe("Identificador del hueco"),
      bottles: z.number().int().min(1).max(1_000_000),
      reason: z.string().trim().min(3).max(300),
    }).strict(),
    route: "POST /v1/stock/bottled-placements/:id/dispose",
    summary: (input) => `Dar de baja ${input.bottles} botellas (${input.reason}). ¿Confirmas?`,
    web: () => "/stock/almacenes",
  }),
];

function stockAdjustSummary(
  input: { qty_units: number; occurred_at: string; reason: string; fiscal_mode?: "auto" | "physical_only" | "post" },
  warning: string | null,
): string {
  const mode = input.fiscal_mode === "physical_only"
    ? " Solo stock físico, sin libro fiscal."
    : input.fiscal_mode === "post"
      ? " Anota también el libro fiscal, aunque quede en negativo."
      : "";
  const note = warning ? ` ${warning}` : "";
  return `Ajustar ${input.qty_units} ud el ${input.occurred_at}. Motivo: ${input.reason}.${mode}${note} ¿Confirmas?`;
}
