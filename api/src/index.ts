import { createApp } from './app';
import { safeLogMessage } from './core/redact';
import { loadConfig } from './config';
import { openClient } from './core/db/open';
import { createWriter, installWriter } from './core/db/writer';
import { registerFermentationAlerts } from './jobs/fermentation-alerts';
import { registerCueReminder } from './jobs/cue-reminder';
import { registerEnologyReminders } from './jobs/enology-reminders';
import { registerOutboxDispatch } from './jobs/outbox';
import { registerRegulatoryDeadlines } from './jobs/regulatory-deadlines';
import { createScheduler } from './jobs/scheduler';
import { migrate } from '../db/migrate';
import { withoutApiPrefix } from './api-prefix';
import { startDeliveryAlertJob } from './jobs/delivery-alerts';

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const client = await openClient(config);
  // Local and Timbal: pending migrations run before the API serves traffic.
  // 0057 (inventory.stock_adjustment) has to exist before an adjustment is posted.
  const migrated = await migrate(client);
  if (migrated.pending.length > 0) {
    console.log(JSON.stringify({ level: 'info', component: 'migrate', applied: migrated.pending }));
  }
  const writer = createWriter(client);
  installWriter(writer);
  try {
    await writer.tryAcquireLease();
  } catch {
    console.log(JSON.stringify({ level: 'error', component: 'writer', code: 'WRITER_LEASE_ACQUIRE' }));
  }
  writer.startMaintenance();
  const role = process.env.WINECORE_ROLE?.trim() || 'app';
  const scheduler = role === 'verifactu-sender'
    ? null
    : createScheduler({ isLeader: async () => (await writer.currentRole()) === 'leader' });
  if (scheduler) {
    registerOutboxDispatch(scheduler, { writer, config });
    registerRegulatoryDeadlines(scheduler, { writer });
    registerFermentationAlerts(scheduler, { writer });
    registerCueReminder(scheduler, writer);
    registerEnologyReminders(scheduler, { writer });
    scheduler.start();
  }
  const app = createApp({ config, writer });
  const stopDeliveryAlerts = startDeliveryAlertJob(writer, config.deliveryAlertHours);
  Bun.serve({
    port: config.port,
    idleTimeout: 120,
    fetch: (request) => app.handle(config.apiBasePath ? request : withoutApiPrefix(request)),
  });
  console.log(JSON.stringify({ level: 'info', event: 'listen', port: config.port, role }));

  const shutdown = async () => {
    stopDeliveryAlerts();
    scheduler?.stop();
    writer.stopMaintenance();
    await client.close?.();
    process.exit(0);
  };
  process.on('SIGINT', () => {
    void shutdown();
  });
  process.on('SIGTERM', () => {
    void shutdown();
  });
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Error interno';
  console.error(safeLogMessage(message));
  // The platform exposes no runtime logs: keep the port open and report the startup failure on every path.
  Bun.serve({
    port: Number(process.env.PORT) || 3000,
    // /healthcheck stays 200 so the platform keeps the process up and the reason is readable on /health.
    fetch: (request) =>
      new URL(request.url).pathname.endsWith('/healthcheck')
        ? Response.json({ status: 'degraded' })
        : Response.json({ status: 'error', stage: 'startup', message }, { status: 503 }),
  });
});
