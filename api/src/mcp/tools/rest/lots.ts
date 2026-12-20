import { z } from "zod";

import type { AnyTool } from "../../registry";
import { defineRestRead, defineRestWrite, restCall } from "../../rest";

const id = z.string().uuid();
const lotCode = z.string().trim().min(2).max(40).describe("Código del lote, p. ej. L25SINT");
const instant = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/)
  .describe("Instante ISO-8601 con zona, p. ej. 2026-10-30T09:00:00+01:00");
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const decimal = z.string().regex(/^-?\d{1,8}(\.\d{1,4})?$/).describe("Número con punto decimal, p. ej. '1.0850'");
const limit = z.number().int().min(1).max(200).optional();
const producer = id.optional().describe("Sociedad elaboradora, solo si el código de lote se repite entre sociedades");
const looseRows = (what: string) => z.array(z.record(z.string(), z.unknown())).describe(what);

const LOT_KINDS = ["grape", "must", "wine", "bottled"] as const;
const LOT_STATUSES = ["active", "depleted", "closed"] as const;
const PHASES = [
  "cold_soak", "aqueous_maceration", "skin_maceration", "post_fermentation_maceration", "alcoholic_fermentation",
  "malolactic_fermentation", "natural_cold_stabilisation", "forced_cold_stabilisation", "protein_stabilisation", "aging",
] as const;
const PHASE_LABELS = "cold_soak maceración en frío, aqueous_maceration maceración acuosa, skin_maceration maceración con hollejos, post_fermentation_maceration maceración posfermentativa, alcoholic_fermentation fermentación alcohólica, malolactic_fermentation maloláctica, natural_cold_stabilisation estabilización por frío natural, forced_cold_stabilisation por frío forzado, protein_stabilisation proteica, aging crianza";

const lotLink = (input: { code: string }) => `/bodega/lotes/${encodeURIComponent(input.code)}`;
const recipeLink = (input: { id: string }) => `/bodega/recetas/${input.id}`;
const lotRead = (name: string, title: string, description: string, suffix: string, extra: Record<string, z.ZodTypeAny> = {}, producerFilter = true) =>
  defineRestRead({
    name,
    module: "cellar",
    scope: "cellar.read",
    title,
    description,
    input: z.object({ code: lotCode, ...(producerFilter ? { producer_entity_id: producer } : {}), ...extra }).strict(),
    route: `GET /v1/lots/:code${suffix}` as `GET /v1/${string}`,
    web: lotLink,
  });

const designFields = z.object({
  destination_kind: z.enum(["reference", "new_collection", "pending"]).describe("reference una referencia existente, new_collection colección nueva, pending sin decidir"),
  wine_id: id.nullable().optional().describe("Vino del catálogo; solo si el destino es una referencia"),
  product_id: id.nullable().optional(),
  collection_name: z.string().min(2).max(80).nullable().optional().describe("Nombre de la colección nueva"),
  vinification: z.enum(["blanco", "tinto", "rosado", "orange", "otro"]),
  destemmed: z.boolean().describe("Si se despalilló"),
  inoculation_kind: z.enum(["espontanea", "comercial"]).describe("Fermentación espontánea o con cepa comercial (exige yeast_lot_code)"),
  yeast_product_id: id.nullable().optional(),
  yeast_lot_code: z.string().max(40).nullable().optional(),
  yeast_name: z.string().min(2).max(80).nullable().optional(),
  practices_applied: z.array(z.string()).describe("Prácticas aplicadas (códigos del catálogo de prácticas del diseño)"),
  practices_not_applied: z.array(z.string()).describe("Prácticas que se evitan"),
  no_intervention: z.boolean().describe("true si es mínima intervención; debe coincidir con la práctica sin_intervencion"),
  aging_method: z.enum(["deposito", "barrica", "damajuana_intemperie", "sin_crianza"]),
  aging_duration_days: z.number().int().min(0).max(3650).nullable().optional(),
  single_plot: z.boolean().describe("Si es de una sola parcela"),
  parcel_id: id.nullable().optional(),
  label_number: z.number().int().min(1).max(99).nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
}).strict();

const recipeChanges = z.object({
  name: z.string().min(2).max(120).optional(),
  notes: z.string().max(2000).nullable().optional(),
  steps: looseRows("Pasos completos de la receta (sustituyen a los actuales): op_type, offset_days, duration_hours, temperature_c, additions, blend_proportions, parameters").optional(),
  design: designFields.partial().optional().describe("Cambios del diseño del borrador; se mezclan con el actual"),
}).strict();

const analysisResult = z.object({
  parameter: z.string().min(1).max(40).describe("Código del parámetro, p. ej. abv, ph, total_acidity, free_so2"),
  value: decimal,
  unit: z.string().min(1).max(20).describe("Unidad del parámetro, tal como la fija la app (p. ej. % vol, g/L, mg/L)"),
}).strict();

const endPhaseFields = {
  code: lotCode,
  id: id.describe("Id de la fase (sale de cellar_lot_phases_list)"),
  ended_at: instant,
  end_evidence: z.enum(["sensory", "analysis", "both"]).optional().describe("Cómo se comprobó el fin: cata, análisis o ambos"),
  end_analysis_id: id.optional(),
  observations: z.string().max(2000).optional(),
};

const enologyEntity = id.describe("Sociedad de la bodega (legal_entity_id)");

export const lotsRestTools: readonly AnyTool[] = [
  defineRestRead({
    name: "cellar_lots_list",
    module: "cellar",
    scope: "cellar.read",
    title: "Lotes",
    description: "La lista de lotes (uva, mosto, vino, embotellado) con volumen y estado; filtros por tipo, estado, añada, ecológico o texto; paginada con next_cursor.",
    input: z.object({
      kind: z.enum(LOT_KINDS).optional().describe("grape uva, must mosto, wine vino, bottled embotellado"),
      status: z.enum(LOT_STATUSES).optional().describe("active activo, depleted agotado, closed cerrado"),
      vintage: z.number().int().min(1990).max(2100).optional().describe("Añada"),
      q: z.string().max(80).optional().describe("Texto a buscar en el código"),
      organic: z.enum(["true", "false"]).optional().describe("true solo ecológicos"),
      limit,
      cursor: z.string().max(200).optional().describe("next_cursor de la página anterior"),
    }).strict(),
    route: "GET /v1/lots",
    web: () => "/bodega/lotes",
  }),
  lotRead("cellar_lot_detail_get", "Ficha del lote", "Un lote con su volumen, estado, añada y dónde está.", ""),
  lotRead("cellar_lot_traceability_get", "Trazabilidad del lote", "De dónde viene el lote y adónde ha ido (hacia arriba, hacia abajo o ambos).", "/traceability", {
    direction: z.enum(["up", "down", "both"]).optional().describe("up de dónde viene, down adónde va, both ambos (por defecto)"),
  }, false),
  lotRead("cellar_lot_moves_list", "Movimientos del lote", "Las operaciones que han tocado el lote, de la más reciente a la más antigua, paginadas con next_cursor.", "/moves", {
    limit,
    cursor: z.string().max(200).optional(),
  }, false),
  lotRead("cellar_lot_additions_list", "Adiciones del lote", "Los productos enológicos añadidos al lote (sulfuroso, ácidos, clarificantes…).", "/additions", {}, false),
  lotRead("cellar_lot_sales_list", "Ventas del lote", "Las ventas que salen de un lote.", "/sales", {}, false),
  lotRead("cellar_lot_analyses_list", "Analíticas del lote", "Las analíticas del lote con sus resultados y avisos de límites.", "/analyses", {}, false),
  lotRead("cellar_lot_analysis_latest_get", "Última analítica del lote", "La analítica más reciente del lote.", "/analyses/latest", {}, false),
  lotRead("cellar_lot_samples_list", "Muestras del lote", "Las tomas de muestras del lote y su destino.", "/samples", {}, false),
  lotRead("cellar_lot_tastings_list", "Catas del lote", "Las catas anotadas sobre el lote.", "/tastings", {}, false),
  lotRead("cellar_lot_evolution_get", "Evolución del lote", "Analíticas, lecturas de fermentación y fases del lote en una sola línea de tiempo.", "/evolution", {}, false),
  lotRead("cellar_lot_fermentation_curve_get", "Curva de fermentación", "Densidad, temperatura y azúcar del lote a lo largo del tiempo.", "/fermentation-curve", {
    vessel_id: id.optional().describe("Solo las lecturas de ese recipiente"),
  }, false),
  lotRead("cellar_lot_phases_list", "Fases del lote", "Las fases de elaboración del lote (maceración, fermentación, estabilización, crianza) y su estado.", "/phases", {}, false),
  lotRead("cellar_lot_plan_get", "Plan del lote", "El último plan de fechas sugerido para el lote a partir de una receta.", "/plan", {}),
  lotRead("cellar_lot_deviations_get", "Desvíos frente a la receta", "Compara lo hecho en el lote con los pasos de una receta.", "/deviations", {
    recipe_id: id.describe("Receta con la que comparar"),
    version_no: z.number().int().min(1).max(9999).optional().describe("Versión de la receta; por defecto la última"),
  }),

  defineRestWrite({
    name: "cellar_lot_update",
    module: "cellar",
    scope: "cellar.operate",
    title: "Corregir lote",
    description: "Corrige el código, la añada, el vino (vía producto), las notas o si es ecológico. Se puede hacer aunque el lote tenga movimientos: el cambio queda en el historial y, si toca existencias, la respuesta avisa sin bloquear. El grado del vino se corrige en el producto.",
    input: z.object({
      code: lotCode,
      next_code: lotCode.optional().describe("Código nuevo; si no se manda, se deja el actual"),
      vintage: z.number().int().min(1990).max(2100).nullable().optional().describe("Añada; null si el lote no tiene un solo año"),
      product_id: id.nullable().optional().describe("Producto de vino al que apunta el lote; null quita el vino"),
      notes: z.string().max(2000).nullable().optional(),
      is_organic: z.boolean().optional(),
    }).strict(),
    route: "PATCH /v1/lots/:code",
    current: { route: "GET /v1/lots/:code" },
    send: (input) => ({
      ...(input.next_code ? { code: input.next_code } : {}),
      ...(input.vintage !== undefined ? { vintage: input.vintage } : {}),
      ...(input.product_id !== undefined ? { product_id: input.product_id } : {}),
      ...(input.notes !== undefined ? { notes: input.notes } : {}),
      ...(input.is_organic !== undefined ? { is_organic: input.is_organic } : {}),
    }),
    summary: (input, current) => {
      const label = current && typeof current === "object" && "code" in current ? String((current as { code: unknown }).code) : input.code;
      return `Corregir el lote ${label}. El cambio queda en el historial. ¿Confirmas?`;
    },
    forewarn: async (ctx, input) => {
      const current = await restCall(ctx, { method: "GET", path: `/v1/lots/${encodeURIComponent(input.code)}` });
      const moved = current && typeof current === "object" && (current as { has_movements?: boolean }).has_movements === true;
      if (!moved) return { warnings: [] };
      return {
        warnings: ["Este lote tiene movimientos. El cambio queda en el historial; revisa si hay que conciliar el libro interno con SILICIE y SISV."],
      };
    },
    web: (input) => `/bodega/lotes/${encodeURIComponent(input.next_code ?? input.code)}`,
  }),
  defineRestWrite({
    name: "cellar_lot_design_update",
    module: "cellar",
    scope: "cellar.operate",
    title: "Guardar diseño del lote",
    description: "Guarda el diseño de destino del lote (destino, vinificación, inoculación, prácticas, crianza). Sustituye el diseño entero: manda todos los campos obligatorios; el actual se lee con lot_design_get.",
    input: z.object({ code: lotCode, design: designFields }).strict(),
    route: "PUT /v1/lots/:code/design",
    current: { route: "GET /v1/lots/:code/design" },
    send: (input) => input.design,
    summary: (input) => `Guardar el diseño del lote ${input.code}. Sustituye el diseño anterior. ¿Confirmas?`,
    web: lotLink,
  }),
  defineRestWrite({
    name: "cellar_lot_recipe_create",
    module: "cellar",
    scope: "cellar.operate",
    title: "Receta desde un lote",
    description: "Crea una receta (borrador) con lo que se hizo en un lote ya elaborado. El lote necesita historial de operaciones.",
    input: z.object({
      code: lotCode,
      name: z.string().min(2).max(120).optional().describe("Nombre; por defecto 'Receta <lote>'"),
      notes: z.string().max(2000).optional(),
    }).strict(),
    route: "POST /v1/lots/:code/recipe",
    summary: (input) => `Crear una receta a partir del lote ${input.code}. ¿Confirmas?`,
    web: lotLink,
  }),
  defineRestWrite({
    name: "cellar_lot_analysis_record",
    module: "cellar",
    scope: "cellar.operate",
    title: "Anotar analítica del lote",
    description: "Anota una analítica del lote con sus resultados. Los valores fuera de rango físico se rechazan y los que pasan los límites del vino se marcan.",
    input: z.object({
      code: lotCode,
      at: instant.describe("Cuándo se tomó la muestra"),
      lab: z.string().min(1).max(120).describe("'internal' si es de bodega, 'external' o el nombre del laboratorio"),
      lab_name: z.string().max(120).optional(),
      kind: z.enum(["grape", "must", "fml_pack", "pre_bottling", "control", "other"]).optional().describe("Tipo; por defecto control"),
      vessel_id: id.optional(),
      result_at: instant.optional().describe("Cuándo llegó el resultado"),
      lab_contact_id: id.optional().describe("Laboratorio, un proveedor de contactos"),
      sample_operation_id: id.optional().describe("Toma de muestras de bodega de la que sale"),
      report_attachment_id: id.optional().describe("Informe ya adjuntado"),
      results: z.array(analysisResult).min(1).max(40),
    }).strict(),
    route: "POST /v1/lots/:code/analyses",
    summary: (input) => `Anotar una analítica con ${input.results.length} resultado(s) en el lote ${input.code}. ¿Confirmas?`,
    web: lotLink,
  }),
  defineRestWrite({
    name: "cellar_lot_tasting_record",
    module: "cellar",
    scope: "cellar.operate",
    title: "Anotar cata del lote",
    description: "Anota una cata rápida sobre un lote (quién, cuándo y qué notó). Para fichas con puntuación usa las herramientas de catas.",
    input: z.object({
      code: lotCode,
      at: instant.describe("Cuándo se cató"),
      author: z.string().min(1).max(120).describe("Quién cata"),
      notes: z.string().min(1).max(4000),
      decision: z.string().max(500).optional().describe("Qué se decide hacer"),
      vessel_id: id.optional(),
      source: z.enum(["manual", "voice", "chat"]).optional().describe("chat si llega por conversación"),
    }).strict(),
    route: "POST /v1/lots/:code/tastings",
    summary: (input) => `Anotar la cata de ${input.author} sobre el lote ${input.code}. ¿Confirmas?`,
    web: lotLink,
  }),
  defineRestWrite({
    name: "cellar_lot_phase_start",
    module: "cellar",
    scope: "cellar.operate",
    title: "Empezar fase del lote",
    description: `Empieza una fase de elaboración del lote. ${PHASE_LABELS}. La fermentación exige inoculation; la crianza, aging_method.`,
    input: z.object({
      code: lotCode,
      phase: z.enum(PHASES),
      started_at: instant,
      vessel_id: id.optional(),
      inoculation: z.enum(["spontaneous", "commercial"]).optional().describe("Solo en fermentaciones; commercial exige inoculum_product_id"),
      inoculum_product_id: id.optional(),
      target_temp_c: z.number().min(-30).max(40).optional().describe("Temperatura objetivo; en el frío se calcula si no se da"),
      aging_method: z.enum(["tank", "barrel", "demijohn_outdoor"]).optional().describe("Solo en crianza"),
      observations: z.string().max(2000).optional(),
    }).strict(),
    route: "POST /v1/lots/:code/phases",
    summary: (input) => `Empezar la fase ${input.phase} del lote ${input.code}. ¿Confirmas?`,
    web: lotLink,
  }),
  defineRestWrite({
    name: "cellar_lot_phase_end",
    module: "cellar",
    scope: "cellar.operate",
    title: "Dar por terminada una fase",
    description: "Cierra una fase en curso como terminada.",
    input: z.object(endPhaseFields).strict(),
    route: "POST /v1/lots/:code/phases/:id/end",
    summary: (input) => `Dar por terminada la fase del lote ${input.code}. ¿Confirmas?`,
    web: lotLink,
  }),
  defineRestWrite({
    name: "cellar_lot_phase_stop",
    module: "cellar",
    scope: "cellar.operate",
    title: "Parar una fase",
    description: "Para una fase en curso sin terminarla (por ejemplo, una fermentación parada).",
    input: z.object(endPhaseFields).strict(),
    route: "POST /v1/lots/:code/phases/:id/stop",
    summary: (input) => `Parar la fase del lote ${input.code} sin terminarla. ¿Confirmas?`,
    web: lotLink,
  }),

  defineRestRead({
    name: "cellar_recipe_get",
    module: "cellar",
    scope: "cellar.read",
    title: "Receta",
    description: "Una receta con todas sus versiones, diseño y pasos.",
    input: z.object({ id }).strict(),
    route: "GET /v1/recipes/:id",
    web: recipeLink,
  }),
  defineRestWrite({
    name: "cellar_recipe_update",
    module: "cellar",
    scope: "cellar.operate",
    title: "Editar receta",
    description: "Cambia nombre, notas, pasos o diseño del borrador de una receta. Una versión publicada no se edita: abre antes una versión nueva. Los pasos se mandan completos.",
    input: z.object({ id, changes: recipeChanges }).strict(),
    route: "PATCH /v1/recipes/:id",
    current: { route: "GET /v1/recipes/:id" },
    send: (input) => input.changes,
    web: recipeLink,
  }),
  defineRestWrite({
    name: "cellar_recipe_version_create",
    module: "cellar",
    scope: "cellar.operate",
    title: "Nueva versión de receta",
    description: "Abre una versión nueva (borrador) de una receta publicada para poder editarla.",
    input: z.object({ id }).strict(),
    route: "POST /v1/recipes/:id/versions",
    current: { route: "GET /v1/recipes/:id" },
    web: recipeLink,
  }),
  defineRestWrite({
    name: "cellar_recipe_publish",
    module: "cellar",
    scope: "cellar.operate",
    title: "Publicar receta",
    description: "Publica el borrador de una receta: queda bloqueado y se puede usar para planes. Solo la propiedad.",
    input: z.object({ id }).strict(),
    route: "POST /v1/recipes/:id/publish",
    current: { route: "GET /v1/recipes/:id" },
    summary: () => "Publicar la receta: el borrador queda bloqueado. ¿Confirmas?",
    web: recipeLink,
  }),

  defineRestRead({
    name: "cellar_analysis_report_get",
    module: "cellar",
    scope: "cellar.read",
    title: "Informe de laboratorio",
    description: "Descarga el PDF o la foto del informe de una analítica (en base64).",
    input: z.object({ id: id.describe("Id de la analítica") }).strict(),
    route: "GET /v1/analyses/:id/report",
  }),
  defineRestWrite({
    name: "cellar_analysis_report_attach",
    module: "cellar",
    scope: "cellar.operate",
    title: "Adjuntar informe a una analítica",
    description: "Sube el PDF, JPEG o PNG del laboratorio a una analítica (máx. 10 MB).",
    input: z.object({
      id: id.describe("Id de la analítica"),
      file_base64: z.string().min(1).describe("El fichero en base64"),
      filename: z.string().trim().min(1).max(180),
      content_type: z.string().trim().min(1).max(100).describe("application/pdf, image/jpeg o image/png"),
    }).strict(),
    route: "POST /v1/analyses/:id/report",
    upload: { field: "file" },
    summary: (input) => `Adjuntar ${input.filename} como informe de la analítica. ¿Confirmas?`,
  }),

  defineRestRead({
    name: "cellar_fermentation_readings_list",
    module: "cellar",
    scope: "cellar.read",
    title: "Lecturas de fermentación",
    description: "Densidad, temperatura y azúcar medidos en un lote o un recipiente (indica uno de los dos), en orden de fecha.",
    input: z.object({
      lot_id: id.optional(),
      vessel_id: id.optional(),
    }).strict(),
    route: "GET /v1/fermentation-readings",
  }),
  defineRestWrite({
    name: "cellar_fermentation_reading_record",
    module: "cellar",
    scope: "cellar.operate",
    title: "Anotar lectura de fermentación",
    description: "Anota densidad (0.9800–1.2000) y/o temperatura (-5 a 45 °C) de un recipiente en fermentación; opcionalmente el azúcar residual en g/L.",
    input: z.object({
      lot_id: id,
      vessel_id: id,
      at: instant.describe("Cuándo se midió; no puede ser futuro"),
      density: z.string().regex(/^\d\.\d{1,4}$/).optional().describe("Densidad en g/mL, p. ej. '1.0850'"),
      temperature_c: z.string().regex(/^-?\d{1,2}(\.\d)?$/).optional().describe("Temperatura en °C, p. ej. '22.5'"),
      sugar: z.string().regex(/^\d{1,3}(\.\d{1,3})?$/).optional().describe("Azúcar residual en g/L"),
      source: z.enum(["manual", "voice", "sensor", "import"]).optional().describe("Origen; por defecto manual"),
    }).strict(),
    route: "POST /v1/fermentation-readings",
    summary: (input) => `Anotar una lectura de fermentación${input.density ? ` (densidad ${input.density})` : ""}${input.temperature_c ? ` a ${input.temperature_c} °C` : ""}. ¿Confirmas?`,
  }),
  defineRestWrite({
    name: "cellar_winemaking_fermentation_alerts_run",
    module: "cellar",
    scope: "cellar.operate",
    title: "Revisar alertas de fermentación",
    description: "Pasa el barrido de alertas de fermentación: abre las que faltan y cierra las resueltas. Devuelve cuántas.",
    input: z.object({}).strict(),
    route: "POST /v1/winemaking/fermentation-alerts/run",
    summary: () => "Revisar ahora las alertas de fermentación. Puede abrir o cerrar avisos. ¿Confirmas?",
  }),

  defineRestRead({
    name: "cellar_enology_so2_calculate",
    module: "cellar",
    scope: "cellar.read",
    title: "Calcular sulfuroso",
    description: "Calcula el SO2 libre necesario y cuánto producto añadir según pH, SO2 libre actual, volumen y tipo de vino. No guarda nada.",
    input: z.object({
      ph: z.union([z.number(), z.string()]).describe("pH, entre 0 y 14"),
      free_so2_mg_l: z.union([z.number(), z.string()]).describe("SO2 libre actual en mg/L"),
      volume_l: z.union([z.number(), z.string()]).describe("Volumen en litros"),
      wine_type: z.enum(["red", "white", "rose", "tinto", "blanco", "rosado"]).optional().describe("Tipo de vino; si das lot_id sale del lote"),
      product: z.object({
        kind: z.enum(["potassium_metabisulfite", "solution"]).describe("Metabisulfito potásico o solución de SO2"),
        so2_percent: z.union([z.number(), z.string()]).optional().describe("% de SO2 de la solución (solo en solution)"),
      }).strict(),
      molecular_target_mg_l: z.union([z.number(), z.string()]).optional(),
      total_so2_mg_l: z.union([z.number(), z.string()]).optional(),
      residual_sugar_g_l: z.union([z.number(), z.string()]).optional(),
      no_added_sulfites: z.boolean().optional(),
      lot_id: id.optional(),
      legal_entity_id: id.optional(),
    }).strict(),
    route: "POST /v1/enology/calculators/so2",
    computeOnly: "Es una calculadora: devuelve la dosis y no guarda nada.",
  }),
  defineRestRead({
    name: "cellar_enology_cold_stabilisation_calculate",
    module: "cellar",
    scope: "cellar.read",
    title: "Calcular estabilización por frío",
    description: "Temperatura objetivo de la estabilización por frío según el grado alcohólico. No guarda nada.",
    input: z.object({ alcohol_pct: z.union([z.number(), z.string()]).describe("Grado alcohólico, % vol (0–25)") }).strict(),
    route: "POST /v1/enology/calculators/cold_stabilisation",
    computeOnly: "Es una calculadora: devuelve la temperatura y no guarda nada.",
  }),
  defineRestRead({
    name: "cellar_enology_probable_alcohol_calculate",
    module: "cellar",
    scope: "cellar.read",
    title: "Calcular alcohol probable",
    description: "Alcohol probable del mosto a partir de azúcares (g/L) o de la densidad (g/L). No guarda nada.",
    input: z.object({
      sugars_g_l: z.union([z.number(), z.string()]).optional().describe("Azúcares en g/L (0–500)"),
      density_g_l: z.union([z.number(), z.string()]).optional().describe("Densidad en g/L (900–1200)"),
      legal_entity_id: id.optional(),
    }).strict(),
    route: "POST /v1/enology/calculators/probable_alcohol",
    computeOnly: "Es una calculadora: devuelve el grado y no guarda nada.",
  }),
  defineRestRead({
    name: "cellar_enology_blend_calculate",
    module: "cellar",
    scope: "cellar.read",
    title: "Calcular coupage",
    description: "Reparte un volumen objetivo entre los componentes de un coupage y avisa si falta vino. No guarda nada.",
    input: z.object({
      target_volume_l: z.union([z.number(), z.string()]).describe("Volumen final en litros"),
      components: z.array(z.object({
        label: z.string().max(80).optional(),
        volume_ml: z.union([z.number(), z.string()]).describe("Volumen propuesto en ml"),
        vessel_id: id.optional(),
        lot_id: id.optional(),
      }).strict()).min(1).max(30),
    }).strict(),
    route: "POST /v1/enology/calculators/blend",
    computeOnly: "Es una calculadora: devuelve el reparto y no guarda nada.",
  }),
  defineRestRead({
    name: "cellar_enology_checks_run",
    module: "cellar",
    scope: "cellar.read",
    title: "Comprobar una operación",
    description: "Revisa una operación de bodega antes de hacerla (prácticas prohibidas, analíticas exigidas, mermas) y devuelve avisos. No guarda nada.",
    input: z.object({
      legal_entity_id: enologyEntity,
      as_of: day.optional().describe("Fecha de la comprobación; por defecto hoy"),
      operation: z.object({
        op_type: z.string().min(3).max(40).describe("Tipo de operación, p. ej. racking, addition"),
        product_state: z.enum(["grape", "must", "wine", "packaged_unlabeled", "packaged_labeled"]),
        input_volume_ml: z.union([z.number(), z.string()]).describe("Volumen que sale, en ml"),
        loss_volume_ml: z.union([z.number(), z.string()]).describe("Merma, en ml"),
        process: z.string().optional(),
        reason: z.string().max(500).optional(),
        additions: z.array(z.object({ name: z.string().min(1), purpose: z.string().optional(), is_so2: z.boolean().optional() })).optional(),
        practices: z.array(z.string()).optional(),
      }).strict(),
      lot: z.record(z.string(), z.unknown()).optional().describe("Datos del lote: id, kind, has_volume, malic_acid_g_l, volatile_acidity_g_l, analyses…"),
    }).strict(),
    route: "POST /v1/enology/checks",
    computeOnly: "Es una comprobación previa: devuelve avisos y no guarda nada.",
  }),
  defineRestRead({
    name: "cellar_enology_settings_get",
    module: "cellar",
    scope: "cellar.read",
    title: "Ajustes de enología",
    description: "Los parámetros enológicos de la sociedad: objetivos de SO2, límites, mermas permitidas, prácticas prohibidas y analíticas exigidas. Solo la propiedad.",
    input: z.object({ legal_entity_id: enologyEntity }).strict(),
    route: "GET /v1/enology/settings",
  }),
  defineRestWrite({
    name: "cellar_enology_settings_update",
    module: "cellar",
    scope: "cellar.operate",
    title: "Cambiar ajustes de enología",
    description: "Cambia parámetros enológicos de la sociedad. Manda solo los grupos que cambian; cada grupo es una lista de filas como las devuelve cellar_enology_settings_get. Solo la propiedad.",
    input: z.object({
      legal_entity_id: enologyEntity,
      parameters: looseRows("Parámetros: code, value o value_text, source_ref, valid_from, confirm").optional(),
      so2_limits: looseRows("Límites de SO2: scope, wine_color, sugar_band, limit_mg_l, source_ref…").optional(),
      loss_tolerances: looseRows("Mermas permitidas: process, product_state, max_pct…").optional(),
      prohibited_practices: looseRows("Prácticas prohibidas: code, name_es, active…").optional(),
      required_analysis: looseRows("Analíticas exigidas: process, parameter_code, active…").optional(),
    }).strict(),
    route: "PUT /v1/enology/settings",
    summary: (input) => `Cambiar los ajustes de enología de la sociedad (${Object.keys(input).filter((key) => key !== "legal_entity_id").join(", ") || "sin cambios"}). ¿Confirmas?`,
  }),
];
