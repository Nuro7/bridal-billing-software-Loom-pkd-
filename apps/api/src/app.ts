import { diagnostics, observeApi } from "./shared/http/diagnostics.js";
import { requireAuth, requireRole } from "./shared/auth/index.js";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { env } from "./shared/env.js";
import { pool } from "./shared/db/client.js";
import { errorHandler } from "./shared/http/asyncHandler.js";
import { authRouter, settingsRouter } from "./modules/m01-access-settings/router.js";
import { customersRouter } from "./modules/m02-customers/router.js";
import { catalogueRouter } from "./modules/m03-catalogue/router.js";
import { inventoryRouter } from "./modules/m04-inventory/router.js";
import {
  documentsRouter,
  filesRouter,
  paymentsRouter,
} from "./modules/m05-money-documents/router.js";
import { salesRouter } from "./modules/m06-sales/router.js";
import { rentalsRouter } from "./modules/m07-rentals/router.js";
import { customOrdersRouter } from "./modules/m08-custom-orders/router.js";
import { purchasingRouter } from "./modules/m09-purchasing/router.js";
import { expensesRouter } from "./modules/m10-expenses-costs/router.js";
import { reportingRouter } from "./modules/m11-reporting/router.js";
import { auditRouter } from "./modules/m12-audit/router.js";
import { notificationsRouter } from "./modules/m13-notifications/router.js";
import { moneyExtras } from "./modules/m05-money-documents/extras.js";
import { rentalCancellationRouter } from "./modules/m07-rentals/cancellation.js";
import { purchaseExtras } from "./modules/m09-purchasing/extras.js";
import { customExtras } from "./modules/m08-custom-orders/extras.js";
import { catalogueExtras } from "./modules/m03-catalogue/extras.js";
import { registerRouter } from "./modules/m11-reporting/registers.js";
import { periodRouter } from "./modules/m11-reporting/periods.js";
import { careRouter } from "./modules/m07-rentals/care.js";
import { expenseReversals } from "./modules/m10-expenses-costs/reversal.js";
import path from "node:path";
import { REPO_ROOT } from "./shared/env.js";

import { financeRouter } from "./modules/m14-finance/router.js";

export function createApp() {
  const app = express();

  function mountApi(prefix: string, router: express.Router) {
    app.use(prefix, (req, res, next) => {
      res.locals.apiMount = req.baseUrl;
      next();
    }, router);
  }
  app.use("/api", observeApi);
  app.use(helmet());
  app.use(
    cors({
      origin: env.WEB_ORIGIN,
      credentials: true,
    }),
  );
  app.use(cookieParser());
  app.use(express.json({ limit: "2mb" }));
  app.use((req,res,next)=>{
    if(!["GET","HEAD","OPTIONS"].includes(req.method)){
      const origin=req.get("Origin");
      const sameApp=[`http://localhost:${env.API_PORT}`,`http://127.0.0.1:${env.API_PORT}`];
      if(origin && origin!==env.WEB_ORIGIN && origin!==`http://127.0.0.1:${new URL(env.WEB_ORIGIN).port}` && !sameApp.includes(origin)){
        res.status(403).json({error:{code:"ORIGIN_REJECTED",message:"Open the application from its configured address before saving changes."}});return;
      }
    }
    const checkMoney=(value:unknown):boolean=>{
      if(!value||typeof value!=="object")return true;
      return Object.entries(value).every(([key,v])=>key.endsWith("Paise")&&typeof v==="number"?Number.isSafeInteger(v):checkMoney(v));
    };
    if(!checkMoney(req.body)){res.status(400).json({error:{code:"INVALID_AMOUNT",message:"Amounts must use safe integer minor units."}});return;}
    next();
  });

  app.get("/health", async (_req, res) => {
    try {
      await pool.query("SELECT 1");
      const { rows } = await pool.query(
        `SELECT worker_name, started_at, completed_at, health_status FROM scheduler_runs ORDER BY started_at DESC LIMIT 1`,
      );
      res.json({ status: "ok", db: "connected", worker: rows[0] ?? null });
    } catch {
      res.status(503).json({ status: "error", db: "disconnected" });
    }
  });

  app.get("/api/diagnostics", requireAuth, requireRole("owner"), (_req, res) => {
    res.set("Cache-Control", "no-store").json(diagnostics.snapshot());
  });
  mountApi("/api/auth", authRouter);
  mountApi("/api", moneyExtras);
  mountApi("/api/settings", settingsRouter);
  mountApi("/api/customers", customersRouter);
  mountApi("/api/catalogue", catalogueExtras);
  mountApi("/api/catalogue", catalogueRouter);
  mountApi("/api/inventory", inventoryRouter);
  mountApi("/api/documents", documentsRouter);
  mountApi("/api/payments", paymentsRouter);
  mountApi("/api/files", filesRouter);
  mountApi("/api/sales", salesRouter);
  mountApi("/api/rentals", rentalCancellationRouter);
  mountApi("/api/rentals", careRouter);
  mountApi("/api/rentals", rentalsRouter);
  mountApi("/api/custom-orders", customExtras);
  mountApi("/api/custom-orders", customOrdersRouter);
  mountApi("/api/purchasing", purchaseExtras);
  mountApi("/api/purchasing", purchasingRouter);
  mountApi("/api/expenses", expensesRouter);
  mountApi("/api/expenses", expenseReversals);
  mountApi("/api/finance", financeRouter);
  mountApi("/api/reports", registerRouter);
  mountApi("/api/reports", periodRouter);
  mountApi("/api/reports", reportingRouter);
  mountApi("/api/audit", auditRouter);
  mountApi("/api/notifications", notificationsRouter);

  const webDist=path.join(REPO_ROOT,"apps","web","dist");
  app.use(express.static(webDist));
  app.use((req,res,next)=>{
    if(req.method!=="GET"||req.path.startsWith("/api/")||req.path==="/api"||req.path==="/health")return next();
    res.sendFile(path.join(webDist,"index.html"),error=>{if(error)next(error);});
  });

  app.use((_req, res) => {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "Route not found" } });
  });

  app.use(errorHandler);
  return app;
}
