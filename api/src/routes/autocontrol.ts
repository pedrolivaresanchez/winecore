import { Elysia } from 'elysia';
import { requirePermission, type GuardDeps } from '../auth/guard';
import type { Writer } from '../core/db/writer';
import { businessDate } from '../core/time';
import { autocontrolFreshness, autocontrolStatus } from '../core/hygiene/autocontrol/hint';
import {
  pdfResponse,
  renderCleaningPdf,
  renderIncidentPdf,
  renderMaintenancePdf,
  renderSo2Pdf,
  renderWaterPdf,
} from '../core/hygiene/autocontrol/pdf';
import {
  cleaningForPdf,
  createCleaning,
  createIncident,
  createMaintenance,
  createSo2,
  createWater,
  getCleaning,
  getIncident,
  getMaintenance,
  getSo2,
  getWater,
  incidentsForPdf,
  listCleaning,
  listIncidents,
  listMaintenance,
  listSo2,
  listWater,
  maintenanceForPdf,
  so2ForPdf,
  wantsPdf,
  waterForPdf,
} from '../core/hygiene/autocontrol/service';

/** Libro de autocontrol. Lectura cellar.read, anotación cellar.operate. No toca stock ni libros fiscales. */
export function autocontrolRoutes(deps: { writer: Writer; guard: GuardDeps }) {
  const { writer, guard } = deps;
  const read = { beforeHandle: requirePermission(guard, 'cellar.read') };
  const operate = { beforeHandle: requirePermission(guard, 'cellar.operate') };
  return new Elysia()
    .get('/v1/hygiene/autocontrol/status', async () => {
      const checks = await autocontrolFreshness(writer, businessDate(new Date()));
      if (!checks) return { threshold_days: 15, stale: false, checks: [], available: false };
      return { ...autocontrolStatus(checks), available: true };
    }, read)
    .get('/v1/hygiene/autocontrol/maintenance', async ({ request }) => {
      if (!wantsPdf(request)) return listMaintenance(writer, request);
      const { period, records } = await maintenanceForPdf(writer, request);
      const one = records.length === 1 ? records[0]?.checked_on : null;
      return pdfResponse(await renderMaintenancePdf(records, period), one ? `vigilancia-mantenimiento-${one}.pdf` : 'vigilancia-mantenimiento.pdf');
    }, read)
    .post('/v1/hygiene/autocontrol/maintenance', async ({ request, set }) => {
      const created = await createMaintenance(writer, request);
      set.status = 201;
      return created;
    }, operate)
    .get('/v1/hygiene/autocontrol/maintenance/:id', async ({ request, params }) => {
      const record = await getMaintenance(writer, params.id);
      if (!wantsPdf(request)) return record;
      return pdfResponse(
        await renderMaintenancePdf([record], { from: record.checked_on, to: record.checked_on }),
        `vigilancia-mantenimiento-${record.checked_on}.pdf`,
      );
    }, read)
    .get('/v1/hygiene/autocontrol/so2', async ({ request }) => {
      if (!wantsPdf(request)) return listSo2(writer, request);
      const { period, records } = await so2ForPdf(writer, request);
      return pdfResponse(await renderSo2Pdf(records, period), 'dosificacion-so2.pdf');
    }, read)
    .post('/v1/hygiene/autocontrol/so2', async ({ request, set }) => {
      const created = await createSo2(writer, request);
      set.status = 201;
      return created;
    }, operate)
    .get('/v1/hygiene/autocontrol/so2/:id', async ({ request, params }) => {
      const record = await getSo2(writer, params.id);
      if (!wantsPdf(request)) return record;
      return pdfResponse(await renderSo2Pdf([record], { from: record.dosed_on, to: record.dosed_on }), `dosificacion-so2-${record.dosed_on}.pdf`);
    }, read)
    .get('/v1/hygiene/autocontrol/cleaning', async ({ request }) => {
      if (!wantsPdf(request)) return listCleaning(writer, request);
      const { period, records } = await cleaningForPdf(writer, request);
      return pdfResponse(await renderCleaningPdf(records, period), 'vigilancia-limpieza.pdf');
    }, read)
    .post('/v1/hygiene/autocontrol/cleaning', async ({ request, set }) => {
      const created = await createCleaning(writer, request);
      set.status = 201;
      return created;
    }, operate)
    .get('/v1/hygiene/autocontrol/cleaning/:id', async ({ request, params }) => {
      const record = await getCleaning(writer, params.id);
      if (!wantsPdf(request)) return record;
      return pdfResponse(
        await renderCleaningPdf([record], { from: record.week_start, to: record.week_end }),
        `vigilancia-limpieza-${record.week_start}.pdf`,
      );
    }, read)
    .get('/v1/hygiene/autocontrol/water', async ({ request }) => {
      if (!wantsPdf(request)) return listWater(writer, request);
      const { period, records } = await waterForPdf(writer, request);
      return pdfResponse(await renderWaterPdf(records, period), 'control-agua.pdf');
    }, read)
    .post('/v1/hygiene/autocontrol/water', async ({ request, set }) => {
      const created = await createWater(writer, request);
      set.status = 201;
      return created;
    }, operate)
    .get('/v1/hygiene/autocontrol/water/:id', async ({ request, params }) => {
      const record = await getWater(writer, params.id);
      if (!wantsPdf(request)) return record;
      return pdfResponse(await renderWaterPdf([record], { from: record.sampled_on, to: record.sampled_on }), `control-agua-${record.sampled_on}.pdf`);
    }, read)
    .get('/v1/hygiene/autocontrol/incidents', async ({ request }) => {
      if (!wantsPdf(request)) return listIncidents(writer, request);
      const { period, records } = await incidentsForPdf(writer, request);
      return pdfResponse(await renderIncidentPdf(records, period), 'incidencias.pdf');
    }, read)
    .post('/v1/hygiene/autocontrol/incidents', async ({ request, set }) => {
      const created = await createIncident(writer, request);
      set.status = 201;
      return created;
    }, operate)
    .get('/v1/hygiene/autocontrol/incidents/:id', async ({ request, params }) => {
      const record = await getIncident(writer, params.id);
      if (!wantsPdf(request)) return record;
      return pdfResponse(
        await renderIncidentPdf([record], { from: record.occurred_on, to: record.occurred_on }),
        `incidencia-${record.occurred_on}.pdf`,
      );
    }, read);
}
