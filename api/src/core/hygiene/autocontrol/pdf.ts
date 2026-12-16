import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { printable, wrapText } from '../../pdf/holded-layout';
import {
  CLEANING_AREAS,
  MAINTENANCE_ITEMS,
  WEEKDAY_LABELS,
  addCivilDays,
  formatDmy,
} from './rules';
import type { CleaningRecord, IncidentRecord, MaintenanceRecord, So2Record, WaterRecord } from './service';

const PAGE: [number, number] = [841.89, 595.28];
const MARGIN = 28;
const SIZE = 8;
const LEADING = 11;

const INK = rgb(0.09, 0.09, 0.09);
const MUTED = rgb(0.35, 0.35, 0.35);
const LINE = rgb(0.45, 0.45, 0.45);
const BAND = rgb(0.94, 0.94, 0.94);

interface Doc {
  doc: PDFDocument;
  regular: PDFFont;
  bold: PDFFont;
  page: PDFPage;
  y: number;
}

export async function renderMaintenancePdf(records: readonly MaintenanceRecord[], period: { from: string; to: string }): Promise<Uint8Array> {
  const doc = await open('Vigilancia plan de mantenimiento de instalaciones y equipos');
  const groups = records.length === 0 ? [[]] : chunk(records, 6);
  groups.forEach((group, index) => {
    if (index > 0) newPage(doc);
    heading(doc, 'Vigilancia plan de mantenimiento de instalaciones y equipos', `Periodo ${formatDmy(period.from)} – ${formatDmy(period.to)}`);
    const labelW = 230;
    const colW = group.length === 0 ? 80 : Math.min(80, (PAGE[0] - MARGIN * 2 - labelW) / group.length);
    const widths = [labelW, ...group.map(() => colW)];
    const header = [
      'Punto',
      ...(group.length === 0 ? [''] : group.map((record) => {
        const late = record.annotated_label ? `\n${record.annotated_label}` : '';
        return `${formatDmy(record.checked_on)}\n${record.responsible}${late}`;
      })),
    ];
    drawRow(doc, header, widths, true);
    for (const item of MAINTENANCE_ITEMS) {
      const cells = [item.label, ...(group.length === 0 ? [''] : group.map((record) => {
        const found = record.items?.find((entry) => entry.code === item.code);
        if (!found || found.result === 'blank') return '';
        return found.result === 'si' ? 'SI' : 'NO';
      }))];
      drawRow(doc, cells, widths, false);
    }
    drawRow(doc, ['Firma', ...(group.length === 0 ? [''] : group.map((record) => record.signature))], widths, true);
    const clear = group.filter((record) => record.no_incidents).map((record) => formatDmy(record.checked_on));
    if (clear.length > 0) note(doc, `Sin incidencias: ${clear.join(', ')}`);
    if (records.length === 0) note(doc, 'Sin anotaciones en este periodo.');
  });
  return save(doc);
}

export async function renderCleaningPdf(records: readonly CleaningRecord[], period: { from: string; to: string }): Promise<Uint8Array> {
  const doc = await open('Ejecución y vigilancia del plan de limpieza y desinfección');
  const sheets = records.length === 0 ? [null] : records;
  sheets.forEach((record, index) => {
    if (index > 0) newPage(doc);
    const title = 'Ejecución y vigilancia del plan de limpieza y desinfección';
    const subtitle = record
      ? `Semana del ${formatDmy(record.week_start)} al ${formatDmy(record.week_end)} · Ejecución: ${record.execution_responsible} · Vigilancia: ${record.surveillance_responsible}`
      : `Periodo ${formatDmy(period.from)} – ${formatDmy(period.to)}`;
    heading(doc, title, subtitle);
    if (record?.annotated_label) note(doc, record.annotated_label);
    const labelW = 210;
    const dayW = (PAGE[0] - MARGIN * 2 - labelW) / 7;
    const widths = [labelW, ...WEEKDAY_LABELS.map(() => dayW)];
    const header = ['Zona', ...WEEKDAY_LABELS.map((name, day) => {
      const date = record ? formatDmy(addCivilDays(record.week_start, day)) : '';
      const closed = record?.closed_days.includes(day) ? '\nX' : '';
      return `${name.slice(0, 3)}\n${date}${closed}`;
    })];
    drawRow(doc, header, widths, true);
    for (const area of CLEANING_AREAS) {
      const cells = [area.label, ...WEEKDAY_LABELS.map((_, day) => {
        if (!record) return '';
        if (record.closed_days.includes(day)) return 'X';
        const mark = record.marks?.find((entry) => entry.area === area.code && entry.day === day);
        if (!mark) return '';
        if (mark.executed && mark.watched) return 'EJEC\nVIGIL';
        return mark.executed ? 'EJEC' : 'VIGIL';
      })];
      drawRow(doc, cells, widths, false);
    }
    if (record?.no_incidents) note(doc, 'Sin incidencias.');
    if (!record) note(doc, 'Sin anotaciones en este periodo.');
  });
  return save(doc);
}

export async function renderSo2Pdf(records: readonly So2Record[], period: { from: string; to: string }): Promise<Uint8Array> {
  const doc = await open('Dosificación de SO2');
  heading(doc, 'Dosificación de SO2', `Periodo ${formatDmy(period.from)} – ${formatDmy(period.to)}`);
  note(doc, 'Registro de dosificación. No afecta al stock ni a los libros fiscales.');
  const widths = [70, 70, 150, 90, 80, 80, 90, 110];
  drawRow(doc, ['Fecha', 'Lote', 'Producto elaborado', 'Etapa', 'Lote SO2', 'Dosis SO2', 'Firma', 'Anotación'], widths, true);
  if (records.length === 0) drawRow(doc, ['', '', '', '', '', '', '', ''], widths, false);
  for (const record of records) {
    drawRow(doc, [
      formatDmy(record.dosed_on),
      record.lot_code,
      record.product_name,
      record.stage,
      record.so2_lot,
      record.dose,
      record.signature,
      record.annotated_label ?? '',
    ], widths, false);
  }
  return save(doc);
}

export async function renderWaterPdf(records: readonly WaterRecord[], period: { from: string; to: string }): Promise<Uint8Array> {
  const doc = await open('Registro control del agua de consumo');
  heading(doc, 'Registro control del agua de consumo', `Periodo ${formatDmy(period.from)} – ${formatDmy(period.to)}`);
  note(doc, 'C.R.L. conforme: 0,2–1,0 mg/l. El asterisco marca un valor fuera de rango. Organoléptico: C conforme, NC no conforme.');
  const widths = [70, 50, 140, 70, 90, 110, 100, 110];
  drawRow(doc, ['Fecha', 'Hora', 'Punto de muestreo', 'C.R.L. mg/l', 'Organoléptico', 'Responsable', 'Firma', 'Anotación'], widths, true);
  if (records.length === 0) drawRow(doc, ['', '', '', '', '', '', '', ''], widths, false);
  for (const record of records) {
    drawRow(doc, [
      formatDmy(record.sampled_on),
      record.sampled_time,
      record.sampling_point,
      record.crl_out_of_range ? `${record.crl_display} *` : record.crl_display,
      record.organoleptic,
      record.responsible,
      record.signature,
      record.annotated_label ?? '',
    ], widths, false);
  }
  return save(doc);
}

export async function renderIncidentPdf(records: readonly IncidentRecord[], period: { from: string; to: string }): Promise<Uint8Array> {
  const doc = await open('Registro de incidencias y medidas correctoras');
  heading(doc, 'Registro de incidencias y medidas correctoras', `Periodo ${formatDmy(period.from)} – ${formatDmy(period.to)}`);
  const widths = [70, 200, 200, 90, 140, 90];
  drawRow(doc, ['Fecha', 'Incidencia', 'Medida correctora', 'Firma', 'Origen', 'Anotación'], widths, true);
  if (records.length === 0) drawRow(doc, ['', '', '', '', '', ''], widths, false);
  for (const record of records) {
    drawRow(doc, [
      formatDmy(record.occurred_on),
      record.description,
      record.corrective_action,
      record.signature,
      record.source_label ?? '',
      record.annotated_label ?? '',
    ], widths, false);
  }
  if (records.length === 0) note(doc, 'Sin incidencias en este periodo.');
  return save(doc);
}

export function pdfResponse(bytes: Uint8Array, filename: string): Response {
  return new Response(Buffer.from(bytes), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
    },
  });
}

async function open(title: string): Promise<Doc> {
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  doc.setCreator('WineCore');
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage(PAGE);
  return { doc, regular, bold, page, y: PAGE[1] - MARGIN };
}

function newPage(doc: Doc): void {
  doc.page = doc.doc.addPage(PAGE);
  doc.y = PAGE[1] - MARGIN;
}

async function save(doc: Doc): Promise<Uint8Array> {
  return doc.doc.save({ useObjectStreams: false });
}

function heading(doc: Doc, title: string, subtitle: string): void {
  doc.page.drawText(printable(doc.bold, title), { x: MARGIN, y: doc.y - 12, size: 12, font: doc.bold, color: INK });
  doc.y -= 18;
  doc.page.drawText(printable(doc.regular, subtitle), { x: MARGIN, y: doc.y - 9, size: 8, font: doc.regular, color: MUTED });
  doc.y -= 16;
}

function note(doc: Doc, text: string): void {
  doc.page.drawText(printable(doc.regular, text), { x: MARGIN, y: doc.y - 9, size: 8, font: doc.regular, color: MUTED });
  doc.y -= 14;
}

function drawRow(doc: Doc, cells: string[], widths: number[], emphasis: boolean): void {
  const font = emphasis ? doc.bold : doc.regular;
  const lines = cells.map((cell, index) => {
    const width = Math.max(8, (widths[index] ?? 40) - 6);
    const wrapped = wrapText(font, cell, SIZE, width);
    return wrapped.length === 0 ? [''] : wrapped;
  });
  const height = Math.max(...lines.map((row) => row.length)) * LEADING + 4;
  if (doc.y - height < MARGIN) newPage(doc);
  const top = doc.y;
  const total = widths.reduce((sum, width) => sum + width, 0);
  if (emphasis) {
    doc.page.drawRectangle({ x: MARGIN, y: top - height, width: total, height, color: BAND });
  }
  let x = MARGIN;
  for (let index = 0; index < cells.length; index += 1) {
    const width = widths[index] ?? 40;
    const block = lines[index] ?? [''];
    block.forEach((line, lineIndex) => {
      doc.page.drawText(line, {
        x: x + 3,
        y: top - 10 - lineIndex * LEADING,
        size: SIZE,
        font,
        color: INK,
      });
    });
    doc.page.drawRectangle({ x, y: top - height, width, height, borderColor: LINE, borderWidth: 0.4 });
    x += width;
  }
  doc.y = top - height;
}

function chunk<T>(rows: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < rows.length; index += size) out.push(rows.slice(index, index + size));
  return out;
}
