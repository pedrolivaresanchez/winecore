import { z } from "zod";

import type { AnyTool } from "../../registry";
import { defineRestRead, defineRestWrite } from "../../rest";
import { CLEANING_AREAS, MAINTENANCE_ITEMS } from "../../../core/hygiene/autocontrol/rules";

const id = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const limit = z.number().int().min(1).max(100).optional();
const cursor = z.string().max(200).optional().describe("next_cursor de la página anterior");
const from = day.optional().describe("Desde esta fecha AAAA-MM-DD");
const to = day.optional().describe("Hasta esta fecha AAAA-MM-DD");
const format = z.enum(["json", "pdf"]).optional().describe("json (por defecto) o pdf de la hoja");

const maintenanceCode = z.enum(MAINTENANCE_ITEMS.map((item) => item.code));
const areaCode = z.enum(CLEANING_AREAS.map((item) => item.code));
const person = z.string().trim().min(2).max(120);
const incident = z.object({
  occurred_on: day,
  description: z.string().trim().min(2).max(2000),
  corrective_action: z.string().trim().min(2).max(2000),
  signature: person,
}).strict();

const listInput = { from, to, limit, cursor, format };
const sheet = (tipo: string) => (input: { id: string }) => `/bodega/higiene/autocontrol/${tipo}/${input.id}`;

export const autocontrolRestTools: readonly AnyTool[] = [
  defineRestRead({
    name: "hygiene_autocontrol_status_get",
    module: "cellar",
    scope: "cellar.read",
    title: "Estado del autocontrol",
    description: "Si la vigilancia de mantenimiento, la de limpieza o el control del agua llevan más de 15 días sin anotarse. Un libro vacío cuenta como pendiente.",
    input: z.object({}).strict(),
    route: "GET /v1/hygiene/autocontrol/status",
    web: () => "/bodega/higiene/autocontrol",
  }),
  defineRestRead({
    name: "hygiene_autocontrol_maintenance_list",
    module: "cellar",
    scope: "cellar.read",
    title: "Vigilancias de mantenimiento",
    description: "Las hojas de vigilancia del plan de mantenimiento de instalaciones y equipos. Con format pdf devuelve el PDF del periodo (from y to obligatorios).",
    input: z.object(listInput).strict(),
    route: "GET /v1/hygiene/autocontrol/maintenance",
    web: () => "/bodega/higiene/autocontrol/mantenimiento",
  }),
  defineRestRead({
    name: "hygiene_autocontrol_maintenance_get",
    module: "cellar",
    scope: "cellar.read",
    title: "Vigilancia de mantenimiento",
    description: "Una hoja de vigilancia de instalaciones y equipos, con SI, NO o en blanco por punto. Con format pdf devuelve esa hoja.",
    input: z.object({ id, format }).strict(),
    route: "GET /v1/hygiene/autocontrol/maintenance/:id",
    web: sheet("mantenimiento"),
  }),
  defineRestWrite({
    name: "hygiene_autocontrol_maintenance_record",
    module: "cellar",
    scope: "cellar.operate",
    title: "Anotar vigilancia de mantenimiento",
    description: "Anota una vigilancia del plan de mantenimiento (fecha, responsable, SI/NO/en blanco por punto y firma). Puede ir sin incidencias o con una incidencia. No mueve stock ni libros fiscales. La fecha del registro y el alta (created_at) se guardan aparte: si se anota más tarde, queda marcado.",
    input: z.object({
      checked_on: day,
      responsible: person,
      signature: person,
      no_incidents: z.boolean().describe("true si la hoja se cierra sin incidencias"),
      items: z.array(z.object({
        code: maintenanceCode,
        result: z.enum(["si", "no", "blank"]).describe("si, no o blank (el papel en blanco)"),
      }).strict()).min(MAINTENANCE_ITEMS.length).max(MAINTENANCE_ITEMS.length),
      incident: incident.nullable().optional(),
    }).strict(),
    route: "POST /v1/hygiene/autocontrol/maintenance",
    summary: (input) => `Anotar la vigilancia de mantenimiento del ${input.checked_on}, responsable ${input.responsible}. No mueve stock ni libros fiscales. ¿Confirmas?`,
    web: () => "/bodega/higiene/autocontrol/mantenimiento",
  }),
  defineRestRead({
    name: "hygiene_autocontrol_so2_list",
    module: "cellar",
    scope: "cellar.read",
    title: "Dosificaciones de SO2",
    description: "El registro de dosificación de SO2. Solo anotaciones: no hay efecto de stock ni fiscal. Con format pdf devuelve la hoja del periodo.",
    input: z.object(listInput).strict(),
    route: "GET /v1/hygiene/autocontrol/so2",
    web: () => "/bodega/higiene/autocontrol/so2",
  }),
  defineRestRead({
    name: "hygiene_autocontrol_so2_get",
    module: "cellar",
    scope: "cellar.read",
    title: "Dosificación de SO2",
    description: "Una dosificación de SO2 (lote, producto, etapa, lote de SO2, dosis y firma). Con format pdf devuelve esa fila como hoja.",
    input: z.object({ id, format }).strict(),
    route: "GET /v1/hygiene/autocontrol/so2/:id",
    web: sheet("so2"),
  }),
  defineRestWrite({
    name: "hygiene_autocontrol_so2_record",
    module: "cellar",
    scope: "cellar.operate",
    title: "Anotar dosificación de SO2",
    description: "Anota una dosificación de SO2 tal como la hoja de papel. El lote es texto libre y no se comprueba contra existencias. No mueve stock, SILICIE ni SISV.",
    input: z.object({
      dosed_on: day,
      lot_code: z.string().trim().min(1).max(80).describe("Lote del vino, como está escrito en la hoja"),
      product_name: z.string().trim().min(1).max(200),
      stage: z.string().trim().min(1).max(80).describe("Etapa, p. ej. fin de fermentación"),
      so2_lot: z.string().trim().min(1).max(40),
      dose: z.string().trim().min(1).max(40).describe("Dosis tal como se anota, p. ej. 33,3 ml/hl"),
      signature: person,
    }).strict(),
    route: "POST /v1/hygiene/autocontrol/so2",
    summary: (input) => `Anotar la dosificación de SO2 del ${input.dosed_on} (${input.dose}) sobre ${input.product_name}. Solo el registro: no mueve stock ni libros fiscales. ¿Confirmas?`,
    web: () => "/bodega/higiene/autocontrol/so2",
  }),
  defineRestRead({
    name: "hygiene_autocontrol_cleaning_list",
    module: "cellar",
    scope: "cellar.read",
    title: "Limpiezas semanales",
    description: "Las hojas semanales de ejecución y vigilancia del plan de limpieza y desinfección. Con format pdf devuelve el periodo.",
    input: z.object(listInput).strict(),
    route: "GET /v1/hygiene/autocontrol/cleaning",
    web: () => "/bodega/higiene/autocontrol/limpieza",
  }),
  defineRestRead({
    name: "hygiene_autocontrol_cleaning_get",
    module: "cellar",
    scope: "cellar.read",
    title: "Limpieza semanal",
    description: "Una semana de limpieza y desinfección, con EJEC y VIGIL por zona y día. Con format pdf devuelve esa hoja.",
    input: z.object({ id, format }).strict(),
    route: "GET /v1/hygiene/autocontrol/cleaning/:id",
    web: sheet("limpieza"),
  }),
  defineRestWrite({
    name: "hygiene_autocontrol_cleaning_record",
    module: "cellar",
    scope: "cellar.operate",
    title: "Anotar limpieza semanal",
    description: "Anota la hoja semanal de ejecución y vigilancia de limpieza. week_start es el lunes. closed_days son índices 0 lunes … 6 domingo tachados. Cada marca es EJEC, VIGIL o las dos. No exige un procedimiento ni una operación de bodega, y no mueve stock.",
    input: z.object({
      week_start: day.describe("Lunes de la semana"),
      execution_responsible: person,
      surveillance_responsible: person,
      no_incidents: z.boolean(),
      closed_days: z.array(z.number().int().min(0).max(6)).max(7),
      marks: z.array(z.object({
        area: areaCode,
        day: z.number().int().min(0).max(6),
        executed: z.boolean().describe("EJEC"),
        watched: z.boolean().describe("VIGIL"),
      }).strict()).max(200),
      incident: incident.nullable().optional(),
    }).strict(),
    route: "POST /v1/hygiene/autocontrol/cleaning",
    summary: (input) => `Anotar la limpieza de la semana del ${input.week_start}. Ejecución: ${input.execution_responsible}. Vigilancia: ${input.surveillance_responsible}. ¿Confirmas?`,
    web: () => "/bodega/higiene/autocontrol/limpieza",
  }),
  defineRestRead({
    name: "hygiene_autocontrol_water_list",
    module: "cellar",
    scope: "cellar.read",
    title: "Controles del agua",
    description: "El registro de control del agua de consumo. Avisa si el cloro residual queda fuera de 0,2–1,0 mg/l. Con format pdf devuelve el periodo.",
    input: z.object(listInput).strict(),
    route: "GET /v1/hygiene/autocontrol/water",
    web: () => "/bodega/higiene/autocontrol/agua",
  }),
  defineRestRead({
    name: "hygiene_autocontrol_water_get",
    module: "cellar",
    scope: "cellar.read",
    title: "Control del agua",
    description: "Un control de agua: hora, punto, cloro residual, examen organoléptico C/NC, responsable y firma. Con format pdf devuelve esa fila.",
    input: z.object({ id, format }).strict(),
    route: "GET /v1/hygiene/autocontrol/water/:id",
    web: sheet("agua"),
  }),
  defineRestWrite({
    name: "hygiene_autocontrol_water_record",
    module: "cellar",
    scope: "cellar.operate",
    title: "Anotar control del agua",
    description: "Anota un control del agua de consumo. crl_mg_l usa punto decimal. Si queda fuera de 0,2–1,0 mg/l el registro se guarda y vuelve con un aviso. Organoléptico: C o NC.",
    input: z.object({
      sampled_on: day,
      sampled_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).describe("Hora HH:MM"),
      sampling_point: z.string().trim().min(1).max(120),
      crl_mg_l: z.string().regex(/^\d{1,3}(\.\d{1,3})?$/).describe("Cloro residual en mg/l, p. ej. 0.500"),
      organoleptic: z.enum(["C", "NC"]).describe("C conforme, NC no conforme"),
      responsible: person,
      signature: person,
    }).strict(),
    route: "POST /v1/hygiene/autocontrol/water",
    summary: (input) => `Anotar el control del agua del ${input.sampled_on} a las ${input.sampled_time} en ${input.sampling_point}, cloro ${input.crl_mg_l} mg/l. ¿Confirmas?`,
    web: () => "/bodega/higiene/autocontrol/agua",
  }),
  defineRestRead({
    name: "hygiene_autocontrol_incidents_list",
    module: "cellar",
    scope: "cellar.read",
    title: "Incidencias de autocontrol",
    description: "El registro de incidencias y medidas correctoras. Con format pdf devuelve el periodo.",
    input: z.object(listInput).strict(),
    route: "GET /v1/hygiene/autocontrol/incidents",
    web: () => "/bodega/higiene/autocontrol/incidencias",
  }),
  defineRestRead({
    name: "hygiene_autocontrol_incidents_get",
    module: "cellar",
    scope: "cellar.read",
    title: "Incidencia de autocontrol",
    description: "Una incidencia con su medida correctora y, si la hay, la vigilancia o la semana de limpieza de la que sale. Con format pdf devuelve esa fila.",
    input: z.object({ id, format }).strict(),
    route: "GET /v1/hygiene/autocontrol/incidents/:id",
    web: sheet("incidencias"),
  }),
  defineRestWrite({
    name: "hygiene_autocontrol_incidents_record",
    module: "cellar",
    scope: "cellar.operate",
    title: "Anotar incidencia de autocontrol",
    description: "Anota una incidencia y su medida correctora. Se puede vincular a una vigilancia de mantenimiento o a una semana de limpieza que no esté marcada sin incidencias. No mueve stock ni libros fiscales.",
    input: z.object({
      occurred_on: day,
      description: z.string().trim().min(2).max(2000),
      corrective_action: z.string().trim().min(2).max(2000),
      signature: person,
      maintenance_check_id: id.nullable().optional(),
      cleaning_week_id: id.nullable().optional(),
    }).strict(),
    route: "POST /v1/hygiene/autocontrol/incidents",
    summary: (input) => `Anotar la incidencia del ${input.occurred_on}: ${input.description}. Medida: ${input.corrective_action}. ¿Confirmas?`,
    web: () => "/bodega/higiene/autocontrol/incidencias",
  }),
];
