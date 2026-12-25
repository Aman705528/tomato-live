import { app } from './app';
import { config } from './config';
import { closeResources, log } from './services/resources';
const server = app.listen(config.PORT, () => log('server.started', { port: config.PORT }));
let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  await new Promise<void>(resolve => server.close(() => resolve()));
  await closeResources();
}
process.once('SIGTERM', () => void shutdown());
process.once('SIGINT', () => void shutdown());
