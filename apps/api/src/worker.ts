import { env } from "./shared/env.js";
import { closeDb } from "./shared/db/client.js";
import { runWorkerTick } from "./modules/m13-notifications/workerService.js";

let stopping = false;

async function loop() {
  console.log(
    `[worker] Boutique OS M13 worker started (poll every ${env.WORKER_POLL_INTERVAL_MS}ms)`,
  );
  while (!stopping) {
    try {
      const res = await runWorkerTick();
      if (res.processed > 0) {
        console.log(`[worker] tick ok — processed ${res.processed} item(s)`);
      }
    } catch (err) {
      console.error("[worker] tick failed:", err);
    }
    await new Promise((resolve) => setTimeout(resolve, env.WORKER_POLL_INTERVAL_MS));
  }
  await closeDb();
}

process.on("SIGINT", () => {
  stopping = true;
});
process.on("SIGTERM", () => {
  stopping = true;
});

void loop();
