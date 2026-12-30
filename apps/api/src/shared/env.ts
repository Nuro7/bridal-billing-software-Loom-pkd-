import { config as loadDotenv } from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load repo root .env when running from apps/api or root
loadDotenv({ path: path.resolve(__dirname, "../../../../.env") });
loadDotenv();

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  API_PORT: z.coerce.number().int().positive().default(4000),
  WEB_ORIGIN: z.string().default("http://localhost:5173"),
  PRINTER_MODE: z.enum(["lan","bluetooth"]).default("lan"),
  PRINTER_LAN_HOST: z.string().trim().optional(),
  PRINTER_LAN_PORT: z.coerce.number().int().min(1).max(65535).default(9100),
  PRINTER_BLUETOOTH_COM: z.string().regex(/^COM[1-9][0-9]*$/i).optional(),
  PRINTER_BLUETOOTH_BAUD: z.coerce.number().int().positive().default(9600),
  PRINTER_COLUMNS: z.coerce.number().int().min(24).max(64).default(42),
  PRINTER_CUT: z.enum(["true","false"]).default("false"),
  LOG_LEVEL: z.string().default("info"),
  DATABASE_URL: z
    .string()
    .min(1)
    .default("postgresql://boutique:boutique_dev_password@localhost:5432/boutique_os"),
  TEST_DATABASE_URL: z.string().optional(),
  SESSION_SECRET: z.string().min(16).default("dev-only-session-secret-change-in-production"),
  SESSION_COOKIE_NAME: z.string().default("boutique_session"),
  SESSION_TTL_HOURS: z.coerce.number().int().positive().default(12),
  STORAGE_DRIVER: z.enum(["local"]).default("local"),
  LOCAL_STORAGE_PATH: z.string().default("./storage/private"),
  MAX_UPLOAD_MB: z.coerce.number().int().positive().default(10),
  WORKER_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(15000),
  WORKER_BATCH_SIZE: z.coerce.number().int().positive().default(25),
  WORKER_LEASE_SECONDS: z.coerce.number().int().positive().default(60),
  WORKER_HEARTBEAT_STALE_SECONDS: z.coerce.number().int().positive().default(120),
  SAMPLE_MODE: z
    .string()
    .optional()
    .transform((v) => v !== "false"),
});

export const env = envSchema.parse(process.env);
export const REPO_ROOT = path.resolve(__dirname, "../../../../");
