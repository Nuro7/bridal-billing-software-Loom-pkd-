import { createApp } from "./app.js";
import { env } from "./shared/env.js";

const app = createApp();

const server=app.listen(env.API_PORT,"127.0.0.1", () => {
  console.log(`[api] Boutique OS API listening on http://localhost:${env.API_PORT}`);
});
for(const signal of ["SIGINT","SIGTERM"] as const)process.on(signal,()=>server.close(()=>process.exit(0)));
