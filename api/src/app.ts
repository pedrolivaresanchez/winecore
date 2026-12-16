import { cors } from '@elysiajs/cors';
import { Elysia } from 'elysia';
import { requestIdFor, requireAnyPermission, requireOwner, requireOwnerOrAdmin, requirePermission, requireUser, requireUserOrMachine } from './auth/guard';
import { isAllowedOrigin, securityHeaders } from './auth/policy';
import { createTimbalAuth } from './auth/timbal';
import type { FetchLike } from './core/db/timbal';
import type { Config } from './config';
import type { Writer } from './core/db/writer';
import type { SupplierInvoiceApprovalHook } from './core/purchasing/approval';
import { noopApprovalHook } from './core/purchasing/approval';
import type { OcrWorkforce } from './core/purchasing/extract';
import { ocrFromEnv } from './core/purchasing/timbal';
import type { AssistantProvider } from './core/assistant/provider';
import { assistantFromConfig } from './core/assistant/timbal';
import { bindFinance } from './core/finance/runtime';
import { installIntegrations } from './core/wiring/integrations';
import { asDomainError, domainError, errorBody } from './core/errors';
import { safeLogMessage } from './core/redact';
import type { InvoiceDocumentStore } from './core/billing/pdf/documents';
import type { RestDispatch } from './mcp/registry';
import { authCallback } from './routes/auth-callback';
import { downloadInvoicePdf } from './routes/invoice-documents';
import {
  getInvoiceDelivery,
  listInvoiceDeliveries,
  listInvoiceDeliveryHistory,
  markInvoiceDeliveryFailed,
  markInvoiceDeliverySent,
  resendInvoiceDelivery,
} from './routes/invoice-delivery';
import { listAudit, verifyAudit } from './routes/audit';
import {
  decideApproval,
  getApproval,
  getApprovalPolicy,
  getApprovalSettings,
  listApprovals,
  putApprovalPolicy,
  putApprovalSettings,
} from './routes/approvals';
import { downloadAttachment, listAttachmentLinks, uploadAttachment } from './routes/attachments';
import {
  confirmTotp,
  enrollTotp,
  listCredentials,
  passkeyRegistrationOptions,
  renameCredential,
  revokeCredential,
  stepUpOptions,
  stepUpVerify,
  verifyPasskeyRegistration,
} from './routes/auth-credentials';
import { catalogRoutes } from './routes/catalog';
import { cellarAssetRoutes } from './routes/cellar-assets';
import { cellarRoutes } from './routes/cellar';
import { vineyardRoutes } from './routes/vineyard';
import { winemakingRoutes } from './routes/winemaking';
import { enologyRoutes } from './routes/enology';
import { lotDesignRoutes } from './routes/lot-design';
import { tastingRoutes } from './routes/tasting';
import { hygieneRoutes } from './routes/hygiene';
import { autocontrolRoutes } from './routes/autocontrol';
import {
  archiveAddress,
  archiveContact,
  archivePerson,
  createAddress,
  createContact,
  createPerson,
  exportContacts,
  getContact,
  getContactSummary,
  listContacts,
  patchAddress,
  patchContact,
  patchPerson,
} from './routes/contacts';
import {
  approveExpense,
  captureExpense,
  requestExpenseApproval,
  exportExpenses,
  deleteExpense,
  getExpense,
  listCategories,
  listExpenses,
  patchExpense,
  rejectExpense,
  validateExpense,
} from './routes/expenses';
import {
  getExportDocuments,
  postExportChecklist,
  postExportDocuments,
  postExportReadiness,
  putExportDocuments,
} from './routes/export-docs';
import { materialRoutes } from './routes/materials';
import { getBankAccounts, postBankAccount } from './routes/finance-accounts';
import { getPayments, getPaymentById, postPayment, postPaymentReverse } from './routes/finance-payments';
import { getReceivables } from './routes/finance-receivables';
import {
  getRemittanceById,
  getRemittanceFile,
  getRemittances,
  postRemittance,
  postRemittanceApproval,
  postRemittanceFile,
  postRemittanceSubmitted,
} from './routes/finance-remittances';
import {
  getBankStatementSuggestions,
  getBankStatements,
  postBankStatement,
  postBankStatementConfirm,
  postBankStatementIgnore,
} from './routes/finance-statements';
import { health } from './routes/health';
import {
  getSettlement,
  getTariff,
  getTariffs,
  patchTariff,
  postActivateTariff,
  postClosePeriod,
  postCloseSettlement,
  postInvoiceRequest,
  postRetireTariff,
  postSettlement,
  postTariff,
} from './routes/intercompany';
import {
  batchIssueExecute,
  batchIssueRequest,
  createInvoice,
  deleteInvoiceRoute,
  discardInvoice,
  exportInvoices,
  getInvoice,
  issueInvoiceRoute,
  listInvoices,
  neverIssuedInvoiceRoute,
  patchInvoice,
  syncHoldedInvoicesPaidRoute,
  validateInvoiceRoute,
  voidInvoiceRoute,
} from './routes/invoices';
import { importStripeInvoiceRoute } from './routes/stripe-import';
import { handleAuthenticatedMcp } from './mcp/http';
import { RateLimiter } from './mcp/rate';
import { createMcpClient, listMcpClients, revokeMcpClient, rotateMcpClient } from './routes/mcp-clients';
import { assistantRoutes } from './routes/assistant';
import { getDashboard } from './routes/dashboard';
import {
  getLegacyDocument,
  getLegacyDocumentPdf,
  getLegacyDocuments,
  getLegacyInvoice,
  getLegacyInvoicePdf,
  getLegacyInvoices,
  getLegacyOverview,
  getLegacyProducts,
} from './routes/legacy';
import { me } from './routes/me';
import { getUsers, patchUserRoute, postUser } from './routes/users';
import { listNotifications, readAllNotifications, readNotification } from './routes/notifications';
import { getReport } from './routes/reports';
import {
  deleteDocumentLogoRoute,
  getDocumentLogoRoute,
  getDocumentProfileRoute,
  postDocumentSampleRoute,
  putDocumentLogoRoute,
  putDocumentProfileRoute,
} from './routes/document-profile';
import { getLegalEntitiesRoute, patchLegalEntityRoute } from './routes/legal-entities';
import { getReadiness } from './routes/setup';
import {
  createNumberSeries,
  createNumberSeriesBulk,
  deactivateNumberSeries,
  getNumberingProposal,
  listNumberSeries,
  openNumberSeries,
} from './routes/series';
import {
  closeInventoryCountRoute,
  commitInventoryCountRoute,
  getInventoryCountRoute,
  listInventoryCountsRoute,
  postInventoryCountRoute,
  putInventoryCountLinesRoute,
  submitInventoryCountRoute,
} from './routes/stock-counts';
import { salesRoutes } from './routes/sales';
import { getSalesDocuments, getSalesDocumentsExport } from './routes/sales-documents';
import { SALES_DOCUMENTS_READ } from './core/sales-documents/list';
import { correctBottled, disposeBottled, stockAdjustment, stockAdjustmentPreview, stockAdjustmentReconciliation, stockBalances, stockFiscalBalances, stockInspection, stockLotRegister, stockMoves, stockWarehouses, unlabeledBottles } from './routes/stock';
import { putValuationSettings, stockValuation, valuationSettings } from './routes/stock-valuation';
import { listRegulatoryObligations, postSyncObligations } from './routes/regulatory-obligations';
import {
  getRegulatorySubmission,
  getSubmissionFile,
  listRegulatorySubmissions,
  postCancelSubmission,
  postCorrectSubmission,
  postMarkResult,
  postMarkSubmitted,
  postRegulatorySubmission,
  postRequestApproval,
  postValidateSubmission,
} from './routes/regulatory-submissions';
import { listSilicieLedgers, postOpenExercise, postSilicieLedger, postValidateLedger } from './routes/silicie-ledgers';
import { getTaxWarehouses } from './routes/tax-warehouses';
import { vineyardNotebookRoutes } from './routes/vineyard-notebook';

export interface AppDeps {
  config: Config;
  writer: Writer;
  log?: (line: string) => void;
  fetchImpl?: FetchLike;
  /** Reloj inyectable (tests). Por defecto el reloj del sistema. */
  now?: () => Date;
  ocr?: OcrWorkforce;
  approvalHook?: SupplierInvoiceApprovalHook;
  invoiceDocuments?: InvoiceDocumentStore;
  /** Límite de llamadas MCP por minuto y cliente. Por defecto 60. */
  mcpRatePerMinute?: number;
  /** Modelo del asistente. Por defecto el workflow de `WINECORE_ASSISTANT_URL`. */
  assistant?: AssistantProvider;
}

const startedAt = new WeakMap<Request, number>();

export function createApp(deps: AppDeps) {
  installIntegrations();
  bindFinance(deps.writer, { dataKey: deps.config.dataKey });
  const log = deps.log ?? ((line: string) => console.log(line));
  const timbalAuth = createTimbalAuth(deps.config, deps.fetchImpl);
  const guardDeps = {
    config: deps.config,
    writer: deps.writer,
    timbalAuth,
    now: deps.now ?? (() => new Date()),
  };
  const http = { config: deps.config, writer: deps.writer, now: deps.now ?? (() => new Date()) };
  const expenses = { ocr: deps.ocr ?? ocrFromEnv(), approvalHook: deps.approvalHook ?? noopApprovalHook };
  const invoiceDeps = {
    writer: deps.writer,
    config: deps.config,
    documents: deps.invoiceDocuments,
  };
  const deliveryDeps = { writer: deps.writer, documents: deps.invoiceDocuments };
  const mcpLimiter = new RateLimiter(deps.mcpRatePerMinute);
  const rest: RestDispatch = {
    handle: (request: Request): Promise<Response> => app.handle(request),
    basePath: deps.config.apiBasePath,
  };
  const app = new Elysia(deps.config.apiBasePath ? { prefix: deps.config.apiBasePath } : {})
    .use(cors({
      origin: (request: Request) => {
        const origin = request.headers.get('origin');
        return origin !== null && isAllowedOrigin(deps.config, origin);
      },
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Authorization', 'Content-Type', 'Accept', 'Idempotency-Key', 'If-Match', 'X-Request-Id'],
      exposeHeaders: ['x-request-id'],
      credentials: true,
    }))
    .onRequest(({ request, set }) => {
      startedAt.set(request, performance.now());
      set.headers['x-request-id'] = requestIdFor(request);
      for (const [name, value] of Object.entries(securityHeaders(deps.config.nodeEnv))) {
        set.headers[name] = value;
      }
    })
    .onAfterResponse(({ request, set }) => {
      const start = startedAt.get(request) ?? performance.now();
      const status = typeof set.status === 'number' ? set.status : 200;
      log(JSON.stringify({
        request_id: requestIdFor(request),
        method: request.method,
        path: new URL(request.url).pathname,
        status,
        ms: Math.max(0, Math.round(performance.now() - start)),
      }));
    })
    .onError(({ code, error, set, request }) => {
      const domain = asDomainError(error);
      if (domain) {
        set.status = domain.httpStatus;
        return errorBody(domain);
      }
      if (code === 'NOT_FOUND') {
        set.status = 404;
        return errorBody(domainError('WC_NOT_FOUND'));
      }
      if (code === 'VALIDATION' || code === 'PARSE') {
        set.status = 422;
        return errorBody(domainError('WC_VALIDATION'));
      }
      log(JSON.stringify({
        request_id: requestIdFor(request),
        code: 'WC_INTERNAL',
        level: 'error',
        message: safeLogMessage(error instanceof Error ? error.message : 'Error interno'),
      }));
      set.status = 500;
      return { code: 'WC_INTERNAL', message: 'Error interno' };
    })
    .get('/health', () => health(deps.config, deps.writer))
    // Timbal's readiness probe: liveness only, it must not depend on the Knowledge Base.
    .get('/healthcheck', () => ({ status: 'ok' }))
    // Public on purpose: the IdP posts the session here. See routes/auth-callback.ts.
    .get('/auth/callback', ({ request }) => authCallback(request))
    .post('/auth/callback', ({ request }) => authCallback(request))
    .get('/v1/me', ({ request }) => me(deps.writer, request), {
      beforeHandle: requireUser(guardDeps),
    })
    .get('/v1/users', ({ request }) => getUsers(deps.writer, request), {
      beforeHandle: requireUser(guardDeps),
    })
    .post('/v1/users', async ({ request, set }) => {
      const created = await postUser(deps.writer, deps.config, request, http.now());
      set.status = 201;
      return created;
    }, {
      beforeHandle: requireOwner(guardDeps),
    })
    .patch('/v1/users/:id', ({ request, params }) => patchUserRoute(deps.writer, deps.config, request, params.id, http.now()), {
      beforeHandle: requireOwner(guardDeps),
    })
    .get('/v1/dashboard', ({ request }) => getDashboard(deps.writer, request, guardDeps.now?.() ?? new Date()), {
      beforeHandle: requireUser(guardDeps),
    })
    .get('/v1/legacy/overview', ({ request }) => getLegacyOverview(deps.writer, request, guardDeps.now?.() ?? new Date()), {
      beforeHandle: requireAnyPermission(guardDeps, ['reports.read', 'finance.read', 'sales.read', 'billing.read']),
    })
    .get('/v1/legacy/invoices', ({ request }) => getLegacyInvoices(deps.writer, request), {
      beforeHandle: requireAnyPermission(guardDeps, ['reports.read', 'finance.read', 'sales.read', 'billing.read', 'purchasing.read']),
    })
    .get('/v1/legacy/invoices/:id/pdf', ({ request, params }) => getLegacyInvoicePdf(deps.writer, request, params.id), {
      beforeHandle: requireAnyPermission(guardDeps, ['reports.read', 'finance.read', 'sales.read', 'billing.read', 'purchasing.read']),
    })
    .get('/v1/legacy/invoices/:id', ({ request, params }) => getLegacyInvoice(deps.writer, request, params.id), {
      beforeHandle: requireAnyPermission(guardDeps, ['reports.read', 'finance.read', 'sales.read', 'billing.read', 'purchasing.read']),
    })
    .get('/v1/legacy/documents', ({ request }) => getLegacyDocuments(deps.writer, request), {
      beforeHandle: requireAnyPermission(guardDeps, ['reports.read', 'finance.read', 'sales.read', 'billing.read']),
    })
    .get('/v1/legacy/documents/:id/pdf', ({ request, params }) => getLegacyDocumentPdf(deps.writer, request, params.id), {
      beforeHandle: requireAnyPermission(guardDeps, ['reports.read', 'finance.read', 'sales.read', 'billing.read']),
    })
    .get('/v1/legacy/documents/:id', ({ request, params }) => getLegacyDocument(deps.writer, request, params.id), {
      beforeHandle: requireAnyPermission(guardDeps, ['reports.read', 'finance.read', 'sales.read', 'billing.read']),
    })
    .get('/v1/legacy/products', ({ request }) => getLegacyProducts(deps.writer, request), {
      beforeHandle: requireAnyPermission(guardDeps, ['catalog.read', 'reports.read', 'finance.read', 'sales.read']),
    })
    // Holded y WineCore en una sola lista; cada libro exige su permiso de lectura.
    .get('/v1/sales-documents', ({ request }) => getSalesDocuments(deps.writer, request, guardDeps.now?.() ?? new Date()), {
      beforeHandle: requireAnyPermission(guardDeps, SALES_DOCUMENTS_READ),
    })
    .get('/v1/sales-documents/export', ({ request }) => getSalesDocumentsExport(deps.writer, request, guardDeps.now?.() ?? new Date()), {
      beforeHandle: requireAnyPermission(guardDeps, SALES_DOCUMENTS_READ),
    })
    .get('/v1/reports/sales.csv', ({ request }) => getReport(deps.writer, request, 'sales'), {
      beforeHandle: requirePermission(guardDeps, 'reports.read'),
    })
    .get('/v1/reports/expenses.csv', ({ request }) => getReport(deps.writer, request, 'expenses'), {
      beforeHandle: requirePermission(guardDeps, 'reports.read'),
    })
    .get('/v1/reports/stock.csv', ({ request }) => getReport(deps.writer, request, 'stock'), {
      beforeHandle: requirePermission(guardDeps, 'reports.read'),
    })
    .get('/v1/reports/sales', ({ request }) => getReport(deps.writer, request, 'sales'), {
      beforeHandle: requirePermission(guardDeps, 'reports.read'),
    })
    .get('/v1/reports/expenses', ({ request }) => getReport(deps.writer, request, 'expenses'), {
      beforeHandle: requirePermission(guardDeps, 'reports.read'),
    })
    .get('/v1/reports/stock', ({ request }) => getReport(deps.writer, request, 'stock'), {
      beforeHandle: requirePermission(guardDeps, 'reports.read'),
    })
    .get('/v1/audit', ({ request }) => listAudit(deps.writer, request), {
      beforeHandle: requirePermission(guardDeps, 'audit.read'),
    })
    .post('/v1/audit/verify', ({ request }) => verifyAudit(deps.writer, request), {
      beforeHandle: requireOwner(guardDeps),
    })
    // Contactos (TASK-CONT-001). export.csv va antes de /:id.
    .get('/v1/contacts', ({ request }) => listContacts(deps.writer, request), {
      beforeHandle: requirePermission(guardDeps, 'contacts.read'),
    })
    .get('/v1/contacts/export.csv', ({ request }) => exportContacts(deps.writer, request), {
      beforeHandle: requirePermission(guardDeps, 'contacts.read'),
    })
    .post('/v1/contacts', async ({ request, set }) => {
      const result = await createContact(deps.writer, request);
      set.status = result.status;
      return result.body;
    }, {
      beforeHandle: requirePermission(guardDeps, 'contacts.write'),
    })
    .get('/v1/contacts/:id', ({ request, params }) => getContact(deps.writer, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'contacts.read'),
    })
    .get('/v1/contacts/:id/summary', ({ request, params }) => getContactSummary(deps.writer, request, params.id, guardDeps.now?.() ?? new Date()), {
      beforeHandle: requirePermission(guardDeps, 'contacts.read'),
    })
    .patch('/v1/contacts/:id', ({ request, params }) => patchContact(deps.writer, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'contacts.write'),
    })
    .post('/v1/contacts/:id/archive', ({ request, params }) => archiveContact(deps.writer, request, params.id, false), {
      beforeHandle: requirePermission(guardDeps, 'contacts.write'),
    })
    .post('/v1/contacts/:id/unarchive', ({ request, params }) => archiveContact(deps.writer, request, params.id, true), {
      beforeHandle: requirePermission(guardDeps, 'contacts.write'),
    })
    .post('/v1/contacts/:id/addresses', ({ request, params }) => createAddress(deps.writer, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'contacts.write'),
    })
    .patch('/v1/contacts/:id/addresses/:aid', ({ request, params }) => patchAddress(deps.writer, request, params.id, params.aid), {
      beforeHandle: requirePermission(guardDeps, 'contacts.write'),
    })
    .post('/v1/contacts/:id/addresses/:aid/archive', ({ request, params }) => archiveAddress(deps.writer, request, params.id, params.aid), {
      beforeHandle: requirePermission(guardDeps, 'contacts.write'),
    })
    .post('/v1/contacts/:id/persons', ({ request, params }) => createPerson(deps.writer, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'contacts.write'),
    })
    .patch('/v1/contacts/:id/persons/:pid', ({ request, params }) => patchPerson(deps.writer, request, params.id, params.pid), {
      beforeHandle: requirePermission(guardDeps, 'contacts.write'),
    })
    .post('/v1/contacts/:id/persons/:pid/archive', ({ request, params }) => archivePerson(deps.writer, request, params.id, params.pid), {
      beforeHandle: requirePermission(guardDeps, 'contacts.write'),
    })
    // Facturación (TASK-FACT-002, 003, 005, 006, 008, 011). Sin Verifactu: el módulo sigue apagado.
    .get('/v1/invoices', ({ request }) => listInvoices(deps.writer, request), {
      beforeHandle: requirePermission(guardDeps, 'billing.read'),
    })
    .get('/v1/invoices/export', ({ request }) => exportInvoices(deps.writer, request), {
      beforeHandle: requirePermission(guardDeps, 'billing.read'),
    })
    .get('/v1/invoices/deliveries/pending', ({ request }) => listInvoiceDeliveries(deliveryDeps, request), {
      beforeHandle: requirePermission(guardDeps, 'billing.deliver'),
    })
    .post('/v1/invoices/batch-issue-request', ({ request }) => batchIssueRequest(deps.writer, request), {
      beforeHandle: requirePermission(guardDeps, 'billing.write'),
    })
    .post('/v1/invoices/batch-issue/:requestId/execute', ({ request, params }) => batchIssueExecute(deps.writer, request, params.requestId), {
      beforeHandle: requirePermission(guardDeps, 'billing.issue'),
    })
    .post('/v1/invoices/import/stripe', async ({ request, set }) => {
      const result = await importStripeInvoiceRoute(deps.writer, request);
      set.status = result.status;
      return result.body;
    }, {
      beforeHandle: requirePermission(guardDeps, 'billing.write'),
    })
    .post('/v1/invoices', async ({ request, set }) => {
      const body = await createInvoice(deps.writer, request);
      set.status = 201;
      return body;
    }, {
      beforeHandle: requirePermission(guardDeps, 'billing.write'),
    })
    .get('/v1/invoices/:id', ({ request, params }) => getInvoice(deps.writer, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'billing.read'),
    })
    .get('/v1/invoices/:id/pdf', ({ request, params }) => downloadInvoicePdf(invoiceDeps, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'billing.read'),
    })
    .get('/v1/invoices/:id/deliveries', ({ request, params }) => listInvoiceDeliveryHistory(deliveryDeps, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'billing.read'),
    })
    .get('/v1/invoices/:id/delivery', ({ request, params }) => getInvoiceDelivery(deliveryDeps, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'billing.deliver'),
    })
    .post('/v1/invoices/:id/delivery/sent', ({ request, params }) => markInvoiceDeliverySent(deliveryDeps, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'billing.deliver'),
    })
    .post('/v1/invoices/:id/delivery/failed', ({ request, params }) => markInvoiceDeliveryFailed(deliveryDeps, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'billing.deliver'),
    })
    .post('/v1/invoices/:id/delivery/resend', ({ request, params }) => resendInvoiceDelivery(deliveryDeps, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'billing.deliver'),
    })
    .patch('/v1/invoices/:id', ({ request, params }) => patchInvoice(deps.writer, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'billing.write'),
    })
    .post('/v1/invoices/:id/validate', ({ request, params }) => validateInvoiceRoute(deps.writer, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'billing.write'),
    })
    .post('/v1/invoices/:id/issue', async ({ request, params, set }) => {
      const result = await issueInvoiceRoute(deps.writer, request, params.id);
      set.status = result.status;
      return result.body;
    }, {
      beforeHandle: requirePermission(guardDeps, 'billing.issue'),
    })
    .post('/v1/invoices/:id/void', async ({ request, params, set }) => {
      const result = await voidInvoiceRoute(deps.writer, request, params.id);
      set.status = result.status;
      return result.body;
    }, {
      beforeHandle: requirePermission(guardDeps, 'billing.void'),
    })
    .post('/v1/invoices/:id/never-issued', ({ request, params }) => neverIssuedInvoiceRoute(deps.writer, request, params.id), {
      beforeHandle: requireOwnerOrAdmin(guardDeps),
    })
    .post('/v1/invoices/holded/sync-paid', ({ request }) => syncHoldedInvoicesPaidRoute(deps.writer, request), {
      beforeHandle: requireOwnerOrAdmin(guardDeps),
    })
    .post('/v1/invoices/:id/discard', ({ request, params }) => discardInvoice(deps.writer, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'billing.write'),
    })
    .delete('/v1/invoices/:id', ({ request, params }) => deleteInvoiceRoute(deps.writer, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'billing.write'),
    })
    // Series de numeración (TASK-CORE-004). Sin borrado.
    // Sociedades y numeración (Ajustes): dirección o administración.
    .get('/v1/number-series', ({ request }) => listNumberSeries(deps.writer, request), {
      beforeHandle: requireOwnerOrAdmin(guardDeps),
    })
    .get('/v1/number-series/proposal', ({ request }) => getNumberingProposal(deps.writer, request), {
      beforeHandle: requireOwnerOrAdmin(guardDeps),
    })
    .post('/v1/number-series/open', async ({ request, set }) => {
      const body = await openNumberSeries(deps.writer, request);
      set.status = 201;
      return body;
    }, {
      beforeHandle: requireOwnerOrAdmin(guardDeps),
    })
    .post('/v1/number-series', async ({ request, set }) => {
      const body = await createNumberSeries(deps.writer, request);
      set.status = 201;
      return body;
    }, {
      beforeHandle: requirePermission(guardDeps, 'settings.manage'),
    })
    .post('/v1/number-series/bulk', async ({ request, set }) => {
      const body = await createNumberSeriesBulk(deps.writer, request);
      const created = body.items.some((item) => item.status !== 'skipped');
      set.status = created ? 201 : 200;
      return body;
    }, {
      beforeHandle: requireOwner(guardDeps),
    })
    .get('/v1/setup/readiness', ({ request }) => getReadiness(deps.writer, request, http.now(), deps.config.deliveryAlertHours), {
      beforeHandle: requireOwnerOrAdmin(guardDeps),
    })
    .get('/v1/legal-entities', ({ request }) => getLegalEntitiesRoute(deps.writer, request), {
      beforeHandle: requireOwnerOrAdmin(guardDeps),
    })
    .patch('/v1/legal-entities/:code', ({ request, params }) => patchLegalEntityRoute(deps.writer, request, params.code), {
      beforeHandle: requireOwnerOrAdmin(guardDeps),
    })
    .get('/v1/legal-entities/:code/document-profile', ({ request, params }) => getDocumentProfileRoute(deps.writer, request, params.code), {
      beforeHandle: requireOwnerOrAdmin(guardDeps),
    })
    .put('/v1/legal-entities/:code/document-profile', ({ request, params }) => putDocumentProfileRoute(deps.writer, request, params.code), {
      beforeHandle: requireOwnerOrAdmin(guardDeps),
    })
    .get('/v1/legal-entities/:code/document-profile/logo', ({ request, params }) => getDocumentLogoRoute(deps.writer, request, params.code), {
      beforeHandle: requireOwnerOrAdmin(guardDeps),
    })
    .put('/v1/legal-entities/:code/document-profile/logo', ({ request, params }) => putDocumentLogoRoute(deps.writer, request, params.code), {
      beforeHandle: requireOwnerOrAdmin(guardDeps),
    })
    .delete('/v1/legal-entities/:code/document-profile/logo', ({ request, params }) => deleteDocumentLogoRoute(deps.writer, request, params.code), {
      beforeHandle: requireOwnerOrAdmin(guardDeps),
    })
    .post('/v1/legal-entities/:code/document-profile/sample', ({ request, params }) => postDocumentSampleRoute(deps.writer, request, params.code), {
      beforeHandle: requireOwnerOrAdmin(guardDeps),
    })
    .post('/v1/number-series/:id/deactivate', ({ request, params }) => deactivateNumberSeries(deps.writer, request, params.id), {
      beforeHandle: requireOwnerOrAdmin(guardDeps),
    })
    // Adjuntos (TASK-CORE-006). El permiso es el del módulo de la tabla enlazada.
    .post('/v1/attachments', async ({ request, set }) => {
      const body = await uploadAttachment(deps.writer, request);
      set.status = 201;
      return body;
    }, {
      beforeHandle: requireUser(guardDeps),
    })
    .get('/v1/attachments', ({ request }) => listAttachmentLinks(deps.writer, request), {
      beforeHandle: requireUser(guardDeps),
    })
    .get('/v1/attachments/:id', ({ request, params }) => downloadAttachment(deps.writer, request, params.id), {
      beforeHandle: requireUser(guardDeps),
    })
    // Avisos propios (TASK-CORE-007). read-all va antes de /:id.
    .get('/v1/notifications', ({ request }) => listNotifications(deps.writer, request), {
      beforeHandle: requireUser(guardDeps),
    })
    .post('/v1/notifications/read-all', ({ request }) => readAllNotifications(deps.writer, request), {
      beforeHandle: requireUser(guardDeps),
    })
    .post('/v1/notifications/:id/read', ({ request, params }) => readNotification(deps.writer, request, params.id), {
      beforeHandle: requireUser(guardDeps),
    })
    // Verificación reforzada (passkey y TOTP) y bandeja de aprobaciones.
    .post('/v1/auth/passkeys/registration/options', ({ request, set }) => passkeyRegistrationOptions(http, request, set), {
      beforeHandle: requireUser(guardDeps),
    })
    .post('/v1/auth/passkeys/registration/verify', ({ request, set, body }) => verifyPasskeyRegistration(http, request, set, body), {
      beforeHandle: requireUser(guardDeps),
    })
    .get('/v1/auth/credentials', ({ request, set }) => listCredentials(http, request, set), {
      beforeHandle: requireUser(guardDeps),
    })
    .patch('/v1/auth/credentials/:id', ({ request, params, set, body }) => renameCredential(http, request, params.id, body, set), {
      beforeHandle: requireUser(guardDeps),
    })
    .post('/v1/auth/credentials/:id/revoke', ({ request, params, set }) => revokeCredential(http, request, params.id, set), {
      beforeHandle: requireUser(guardDeps),
    })
    .post('/v1/auth/totp/enroll', ({ request, set }) => enrollTotp(http, request, set), {
      beforeHandle: requireUser(guardDeps),
    })
    .post('/v1/auth/totp/confirm', ({ request, set, body }) => confirmTotp(http, request, set, body), {
      beforeHandle: requireUser(guardDeps),
    })
    .post('/v1/auth/step-up/options', ({ request, set }) => stepUpOptions(http, request, set), {
      beforeHandle: requireUser(guardDeps),
    })
    .post('/v1/auth/step-up/verify', ({ request, set, body }) => stepUpVerify(http, request, set, body), {
      beforeHandle: requireUser(guardDeps),
    })
    .get('/v1/approvals', ({ request }) => listApprovals(http, request), {
      beforeHandle: requireUserOrMachine(guardDeps),
    })
    .get('/v1/approvals/:id', ({ request, params }) => getApproval(http, request, params.id), {
      beforeHandle: requireUserOrMachine(guardDeps),
    })
    .post('/v1/approvals/:id/decide', ({ request, params, body }) => decideApproval(http, request, params.id, body, expenses.approvalHook), {
      beforeHandle: requireUserOrMachine(guardDeps),
    })
    .get('/v1/approval-policies', ({ request }) => getApprovalPolicy(http, request), {
      beforeHandle: requireOwner(guardDeps),
    })
    .put('/v1/approval-policies/:kind', ({ request, params, body }) => putApprovalPolicy(http, request, params.kind, body), {
      beforeHandle: requireOwner(guardDeps),
    })
    .get('/v1/approval-settings', () => getApprovalSettings(http), {
      beforeHandle: requireOwner(guardDeps),
    })
    .put('/v1/approval-settings', ({ request, body }) => putApprovalSettings(http, request, body), {
      beforeHandle: requireOwner(guardDeps),
    })
    // SILICIE y calendario regulatorio. El fichero se descarga; no se envía a la AEAT.
    .get('/v1/tax-warehouses', ({ request }) => getTaxWarehouses(http, request), {
      beforeHandle: requirePermission(guardDeps, 'regulatory.read'),
    })
    .get('/v1/regulatory/obligations', ({ request }) => listRegulatoryObligations(http, request), {
      beforeHandle: requirePermission(guardDeps, 'regulatory.read'),
    })
    .post('/v1/regulatory/obligations/sync', ({ request }) => postSyncObligations(http, request), {
      beforeHandle: requirePermission(guardDeps, 'regulatory.prepare'),
    })
    .get('/v1/regulatory/submissions', ({ request }) => listRegulatorySubmissions(http, request), {
      beforeHandle: requirePermission(guardDeps, 'regulatory.read'),
    })
    .post('/v1/regulatory/submissions', ({ request }) => postRegulatorySubmission(http, request), {
      beforeHandle: requirePermission(guardDeps, 'regulatory.prepare'),
    })
    .get('/v1/regulatory/submissions/:id/file', ({ request, params }) => getSubmissionFile(http, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'regulatory.read'),
    })
    .post('/v1/regulatory/submissions/:id/validate', ({ request, params }) => postValidateSubmission(http, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'regulatory.prepare'),
    })
    .post('/v1/regulatory/submissions/:id/request-approval', ({ request, params }) => postRequestApproval(http, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'regulatory.prepare'),
    })
    .post('/v1/regulatory/submissions/:id/mark-submitted', ({ request, params }) => postMarkSubmitted(http, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'regulatory.prepare'),
    })
    .post('/v1/regulatory/submissions/:id/mark-result', ({ request, params }) => postMarkResult(http, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'regulatory.prepare'),
    })
    .post('/v1/regulatory/submissions/:id/correct', ({ request, params }) => postCorrectSubmission(http, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'regulatory.prepare'),
    })
    .post('/v1/regulatory/submissions/:id/cancel', ({ request, params }) => postCancelSubmission(http, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'regulatory.prepare'),
    })
    .get('/v1/regulatory/submissions/:id', ({ request, params }) => getRegulatorySubmission(http, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'regulatory.read'),
    })
    .get('/v1/silicie-ledgers', ({ request }) => listSilicieLedgers(http, request), {
      beforeHandle: requirePermission(guardDeps, 'regulatory.read'),
    })
    .post('/v1/silicie-ledgers', ({ request }) => postSilicieLedger(http, request), {
      beforeHandle: requirePermission(guardDeps, 'regulatory.prepare'),
    })
    .post('/v1/silicie-ledgers/:id/validate', ({ request, params }) => postValidateLedger(http, request, params.id), {
      beforeHandle: requireUser(guardDeps),
    })
    .post('/v1/silicie-exercises', async ({ request, set }) => {
      const opened = await postOpenExercise(http, request);
      set.status = opened.created ? 201 : 200;
      return opened;
    }, {
      beforeHandle: requireUser(guardDeps),
    })
    .use(catalogRoutes(guardDeps))
    // Existencias (stock): saldos, informe, movimientos y aforos.
    .post('/v1/stock/adjustments/preview', ({ request }) => stockAdjustmentPreview(deps.writer, request), {
      beforeHandle: requirePermission(guardDeps, 'inventory.count'),
    })
    .get('/v1/stock/adjustments/reconciliation', () => stockAdjustmentReconciliation(deps.writer), {
      beforeHandle: requirePermission(guardDeps, 'inventory.read'),
    })
    .post('/v1/stock/adjustments', async ({ request, set }) => {
      const created = await stockAdjustment(deps.writer, request);
      set.status = 201;
      return created;
    }, {
      beforeHandle: requirePermission(guardDeps, 'inventory.count'),
    })
    .post('/v1/stock/lots', async ({ request, set }) => {
      const created = await stockLotRegister(deps.writer, request);
      set.status = 201;
      return created;
    }, {
      beforeHandle: requirePermission(guardDeps, 'inventory.count'),
    })
    .get('/v1/stock/balances', ({ request }) => stockBalances(deps.writer, request), {
      beforeHandle: requirePermission(guardDeps, 'inventory.read'),
    })
    .get('/v1/stock/unlabeled', () => unlabeledBottles(deps.writer), {
      beforeHandle: requirePermission(guardDeps, 'inventory.read'),
    })
    .get('/v1/stock/warehouses', () => stockWarehouses(deps.writer), {
      beforeHandle: requirePermission(guardDeps, 'inventory.read'),
    })
    .get('/v1/stock/valuation', ({ request }) => stockValuation(deps.writer, request), {
      beforeHandle: requirePermission(guardDeps, 'inventory.read'),
    })
    .get('/v1/stock/valuation-settings', ({ request }) => valuationSettings(deps.writer, request), {
      beforeHandle: requirePermission(guardDeps, 'inventory.read'),
    })
    .put('/v1/stock/valuation-settings', ({ request }) => putValuationSettings(deps.writer, request), {
      beforeHandle: requirePermission(guardDeps, 'inventory.count'),
    })
    .patch('/v1/stock/bottled-placements/:id', ({ request, params }) => correctBottled(deps.writer, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'inventory.count'),
    })
    .post('/v1/stock/bottled-placements/:id/dispose', ({ request, params }) => disposeBottled(deps.writer, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'inventory.count'),
    })
    .get('/v1/stock/fiscal-balances', ({ request }) => stockFiscalBalances(deps.writer, request), {
      beforeHandle: requirePermission(guardDeps, 'inventory.read'),
    })
    .get('/v1/stock/inspection-report', ({ request }) => stockInspection(deps.writer, request), {
      beforeHandle: requirePermission(guardDeps, 'inventory.read'),
    })
    .get('/v1/stock/moves', ({ request }) => stockMoves(deps.writer, request), {
      beforeHandle: requirePermission(guardDeps, 'inventory.read'),
    })
    .get('/v1/inventory-counts', ({ request }) => listInventoryCountsRoute(deps.writer, request), {
      beforeHandle: requirePermission(guardDeps, 'inventory.read'),
    })
    .get('/v1/inventory-counts/:id', ({ params }) => getInventoryCountRoute(deps.writer, params.id), {
      beforeHandle: requirePermission(guardDeps, 'inventory.read'),
    })
    .post('/v1/inventory-counts', ({ request }) => postInventoryCountRoute(deps.writer, request), {
      beforeHandle: requirePermission(guardDeps, 'inventory.count'),
    })
    .put('/v1/inventory-counts/:id/lines', ({ request, params }) => putInventoryCountLinesRoute(deps.writer, request, params), {
      beforeHandle: requirePermission(guardDeps, 'inventory.count'),
    })
    .post('/v1/inventory-counts/:id/close', ({ request, params }) => closeInventoryCountRoute(deps.writer, request, params), {
      beforeHandle: requirePermission(guardDeps, 'inventory.count'),
    })
    .post('/v1/inventory-counts/:id/post-request', ({ request, params }) => submitInventoryCountRoute(deps.writer, request, params), {
      beforeHandle: requirePermission(guardDeps, 'inventory.count'),
    })
    .post('/v1/inventory-counts/:id/post', ({ request, params }) => commitInventoryCountRoute(deps.writer, request, params), {
      beforeHandle: requirePermission(guardDeps, 'inventory.count'),
    })
    // Bodega: ubicaciones, recipientes, lotes y operaciones.
    .use(cellarRoutes({ writer: deps.writer, guard: guardDeps, publicUrl: deps.config.appPublicUrl }))
    // Exportación (TASK-FACT-013). El ajuste es solo del titular y queda auditado.
    .get('/v1/export/documents-by-country', () => getExportDocuments(deps.writer), {
      beforeHandle: requireOwner(guardDeps),
    })
    .put('/v1/export/documents-by-country', ({ request }) => putExportDocuments(deps.writer, request), {
      beforeHandle: requireOwner(guardDeps),
    })
    .post('/v1/export/readiness', ({ request }) => postExportReadiness(deps.writer, request), {
      beforeHandle: requireOwner(guardDeps),
    })
    .post('/v1/export/checklist', ({ request }) => postExportChecklist(deps.writer, request), {
      beforeHandle: requireOwner(guardDeps),
    })
    .post('/v1/export/documents', ({ request }) => postExportDocuments(deps.writer, request), {
      beforeHandle: requireOwner(guardDeps),
    })
    .use(materialRoutes(guardDeps))
    // Ventas: reglas D3, presupuestos, pedidos y albaranes.
    .use(salesRoutes(deps.writer, guardDeps))
    // Intercompañía (TASK-CAT-003, TASK-FACT-009). La tarifa la cambia solo dirección.
    .get('/v1/intercompany/tariffs', () => getTariffs(deps.writer), {
      beforeHandle: requirePermission(guardDeps, 'billing.read'),
    })
    .get('/v1/intercompany/tariffs/:id', ({ params }) => getTariff(deps.writer, params.id), {
      beforeHandle: requirePermission(guardDeps, 'billing.read'),
    })
    .post('/v1/intercompany/tariffs', async ({ request, set }) => {
      const result = await postTariff(deps.writer, request);
      set.status = result.status;
      return result.body;
    }, {
      beforeHandle: requireOwner(guardDeps),
    })
    .patch('/v1/intercompany/tariffs/:id', ({ request, params }) => patchTariff(deps.writer, request, params.id), {
      beforeHandle: requireOwner(guardDeps),
    })
    .post('/v1/intercompany/tariffs/:id/activate', ({ request, params }) => postActivateTariff(deps.writer, request, params.id), {
      beforeHandle: requireOwner(guardDeps),
    })
    .post('/v1/intercompany/tariffs/:id/retire', ({ request, params }) => postRetireTariff(deps.writer, request, params.id), {
      beforeHandle: requireOwner(guardDeps),
    })
    .get('/v1/intercompany/settlements', ({ request }) => getSettlement(deps.writer, request), {
      beforeHandle: requirePermission(guardDeps, 'billing.read'),
    })
    .post('/v1/intercompany/settlements/close', ({ request }) => postClosePeriod(deps.writer, request), {
      beforeHandle: requirePermission(guardDeps, 'billing.write'),
    })
    .post('/v1/intercompany/settlements', ({ request }) => postSettlement(deps.writer, request), {
      beforeHandle: requirePermission(guardDeps, 'billing.write'),
    })
    .post('/v1/intercompany/settlements/:id/close', ({ request, params }) => postCloseSettlement(deps.writer, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'billing.write'),
    })
    .post('/v1/intercompany/settlements/:id/invoice-request', ({ request, params }) => postInvoiceRequest(deps.writer, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'billing.write'),
    })
    // Gastos (TASK-COMP-001..003). export y capture van antes de /:id.
    .get('/v1/expense-categories', () => listCategories(deps.writer), {
      beforeHandle: requirePermission(guardDeps, 'purchasing.read'),
    })
    .get('/v1/supplier-invoices/export', ({ request }) => exportExpenses(deps.writer, request), {
      beforeHandle: requirePermission(guardDeps, 'purchasing.read'),
    })
    .get('/v1/supplier-invoices', ({ request }) => listExpenses(deps.writer, request), {
      beforeHandle: requirePermission(guardDeps, 'purchasing.read'),
    })
    .post('/v1/supplier-invoices/capture', async ({ request, set }) => {
      const result = await captureExpense(deps.writer, request, expenses);
      set.status = result.status;
      return result.body;
    }, {
      beforeHandle: requirePermission(guardDeps, 'purchasing.write'),
    })
    .get('/v1/supplier-invoices/:id', ({ request, params }) => getExpense(deps.writer, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'purchasing.read'),
    })
    .patch('/v1/supplier-invoices/:id', ({ request, params }) => patchExpense(deps.writer, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'purchasing.write'),
    })
    .delete('/v1/supplier-invoices/:id', ({ request, params }) => deleteExpense(deps.writer, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'purchasing.write'),
    })
    .post('/v1/supplier-invoices/:id/validate', ({ request, params }) => validateExpense(deps.writer, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'purchasing.write'),
    })
    .post('/v1/supplier-invoices/:id/request-approval', ({ request, params }) => requestExpenseApproval(deps.writer, request, params.id, expenses), {
      beforeHandle: requirePermission(guardDeps, 'purchasing.write'),
    })
    .post('/v1/supplier-invoices/:id/approve', ({ request, params }) => approveExpense(deps.writer, request, params.id, expenses), {
      beforeHandle: requirePermission(guardDeps, 'purchasing.approve'),
    })
    .post('/v1/supplier-invoices/:id/reject', ({ request, params }) => rejectExpense(deps.writer, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'purchasing.write'),
    })
    // Finanzas: cobros, pendientes, extractos y remesas SEPA.
    .get('/v1/receivables', ({ request }) => getReceivables(deps.writer, request), {
      beforeHandle: requirePermission(guardDeps, 'finance.read'),
    })
    .get('/v1/payments', ({ request }) => getPayments(deps.writer, request), {
      beforeHandle: requirePermission(guardDeps, 'finance.read'),
    })
    .post('/v1/payments', async ({ request, set }) => {
      const result = await postPayment(deps.writer, request);
      set.status = result.status;
      return result.body;
    }, {
      beforeHandle: requirePermission(guardDeps, 'finance.write'),
    })
    .get('/v1/payments/:id', ({ request, params }) => getPaymentById(deps.writer, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'finance.read'),
    })
    .post('/v1/payments/:id/reverse', async ({ request, params, set }) => {
      const result = await postPaymentReverse(deps.writer, request, params.id);
      set.status = result.status;
      return result.body;
    }, {
      beforeHandle: requirePermission(guardDeps, 'finance.manage'),
    })
    .get('/v1/bank-accounts', ({ request }) => getBankAccounts(deps.writer, request), {
      beforeHandle: requirePermission(guardDeps, 'finance.read'),
    })
    .post('/v1/bank-accounts', async ({ request, set }) => {
      const result = await postBankAccount(deps.writer, request);
      set.status = result.status;
      return result.body;
    }, {
      beforeHandle: requirePermission(guardDeps, 'finance.manage'),
    })
    .get('/v1/bank-statements', ({ request }) => getBankStatements(deps.writer, request), {
      beforeHandle: requirePermission(guardDeps, 'finance.read'),
    })
    .post('/v1/bank-statements', async ({ request, set }) => {
      const result = await postBankStatement(deps.writer, request);
      set.status = result.status;
      return result.body;
    }, {
      beforeHandle: requirePermission(guardDeps, 'finance.write'),
    })
    .get('/v1/bank-statements/:id/suggestions', ({ request, params }) => getBankStatementSuggestions(deps.writer, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'finance.read'),
    })
    .post('/v1/bank-statements/:id/lines/:lineId/confirm', async ({ request, params, set }) => {
      const result = await postBankStatementConfirm(deps.writer, request, params.id, params.lineId);
      set.status = result.status;
      return result.body;
    }, {
      beforeHandle: requirePermission(guardDeps, 'finance.write'),
    })
    .post('/v1/bank-statements/:id/lines/:lineId/ignore', async ({ request, params, set }) => {
      const result = await postBankStatementIgnore(deps.writer, request, params.id, params.lineId);
      set.status = result.status;
      return result.body;
    }, {
      beforeHandle: requirePermission(guardDeps, 'finance.write'),
    })
    .get('/v1/remittances', ({ request }) => getRemittances(deps.writer, request), {
      beforeHandle: requirePermission(guardDeps, 'finance.read'),
    })
    .post('/v1/remittances', async ({ request, set }) => {
      const result = await postRemittance(deps.writer, request);
      set.status = result.status;
      return result.body;
    }, {
      beforeHandle: requirePermission(guardDeps, 'finance.manage'),
    })
    .get('/v1/remittances/:id/file', ({ request, params }) => getRemittanceFile(deps.writer, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'finance.manage'),
    })
    .get('/v1/remittances/:id', ({ request, params }) => getRemittanceById(deps.writer, request, params.id), {
      beforeHandle: requirePermission(guardDeps, 'finance.read'),
    })
    .post('/v1/remittances/:id/request-approval', async ({ request, params, set }) => {
      const result = await postRemittanceApproval(deps.writer, request, params.id);
      set.status = result.status;
      return result.body;
    }, {
      beforeHandle: requirePermission(guardDeps, 'finance.manage'),
    })
    .post('/v1/remittances/:id/generate', async ({ request, params, set }) => {
      const result = await postRemittanceFile(deps.writer, request, params.id);
      set.status = result.status;
      return result.body;
    }, {
      beforeHandle: requirePermission(guardDeps, 'finance.manage'),
    })
    .post('/v1/remittances/:id/submitted', async ({ request, params, set }) => {
      const result = await postRemittanceSubmitted(deps.writer, request, params.id);
      set.status = result.status;
      return result.body;
    }, {
      beforeHandle: requirePermission(guardDeps, 'finance.manage'),
    })
    // MCP (Streamable HTTP, sin estado). Con API_BASE_PATH=/api queda en /api/m2m/mcp.
    .post('/m2m/mcp', ({ request }) => handleAuthenticatedMcp({
      config: deps.config,
      writer: deps.writer,
      now: http.now,
      limiter: mcpLimiter,
      rest,
    }, request), {
      beforeHandle: requireUserOrMachine(guardDeps),
    })
    .get('/v1/mcp/clients', () => listMcpClients(deps.writer), {
      beforeHandle: requireOwner(guardDeps),
    })
    .post('/v1/mcp/clients', async ({ request, set }) => {
      const result = await createMcpClient(deps.writer, request, http.now());
      set.status = result.status;
      return result.body;
    }, {
      beforeHandle: requireOwner(guardDeps),
    })
    .post('/v1/mcp/clients/:id/rotate', ({ request, params }) => rotateMcpClient(deps.writer, request, params.id, http.now()), {
      beforeHandle: requireOwner(guardDeps),
    })
    .post('/v1/mcp/clients/:id/revoke', ({ request, params }) => revokeMcpClient(deps.writer, request, params.id, http.now()), {
      beforeHandle: requireOwner(guardDeps),
    })
    .use(assistantRoutes({
      guard: guardDeps,
      writer: deps.writer,
      now: http.now,
      provider: deps.assistant ?? assistantFromConfig(deps.config),
      limiter: mcpLimiter,
      log,
      rest,
    }))
    .use(vineyardRoutes(guardDeps))
    .use(winemakingRoutes({ writer: deps.writer, guard: guardDeps }))
    .use(vineyardNotebookRoutes(guardDeps))
    .use(enologyRoutes({ writer: deps.writer, guard: guardDeps, now: deps.now }))
    .use(cellarAssetRoutes({ writer: deps.writer, guard: guardDeps }))
    .use(lotDesignRoutes({ writer: deps.writer, guard: guardDeps }))
    .use(tastingRoutes({ writer: deps.writer, guard: guardDeps }))
    .use(hygieneRoutes({ writer: deps.writer, guard: guardDeps }))
    .use(autocontrolRoutes({ writer: deps.writer, guard: guardDeps }));
  return app;
}
