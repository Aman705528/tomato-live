import { startDispatchWorker } from './runtime';
import { closeResources, log } from '../services/resources';

async function main() {
  const stop = await startDispatchWorker();
  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    await stop();
    await closeResources();
  };
  process.once('SIGTERM', () => void shutdown());
  process.once('SIGINT', () => void shutdown());
}
void main().catch(async error => {
  log('dispatch.start_failed', { error: String(error) });
  process.exitCode = 1;
  await closeResources();
});
