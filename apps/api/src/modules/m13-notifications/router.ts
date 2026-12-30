import { Router } from "express";
import { z } from "zod";
import { pool } from "../../shared/db/client.js";
import { requireAuth, requireRole } from "../../shared/auth/index.js";
import { asyncHandler } from "../../shared/http/asyncHandler.js";
import { env } from "../../shared/env.js";
import { withTransaction } from "../../shared/db/client.js";
import { writeAudit } from "../../shared/audit/index.js";
import { NotFoundError } from "../../shared/errors/index.js";

export const notificationsRouter = Router();
notificationsRouter.use(requireAuth);

notificationsRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const filter = typeof req.query.filter === "string" ? req.query.filter : "active";
    const { rows } = await pool.query(
      `SELECT n.id, n.event_type, n.severity, n.source_table, n.source_id, n.source_link,
              n.summary_text, n.due_at, n.state, n.resolved_at, n.created_at,
              nr.read_at, nr.snoozed_until, nr.acknowledged_at
       FROM notifications n
       JOIN notification_recipients nr ON nr.notification_id = n.id
       WHERE nr.staff_id = $1
         AND ($3='owner' OR $3='counter' AND n.event_type NOT IN ('supplier_payment_due','dress_review','customer_refund_due')
           OR $3='tailor' AND n.source_table='custom_orders' AND n.event_type IN ('custom_trial','custom_delivery')
             AND EXISTS(SELECT 1 FROM custom_orders co WHERE co.id=n.source_id AND co.assigned_tailor_id=$1))
         AND ($2 IN ('all','resolved','overdue') OR nr.snoozed_until IS NULL OR nr.snoozed_until<=now())
         AND (
           $2 = 'all'
           OR ($2 = 'unread' AND nr.read_at IS NULL AND n.state = 'active')
           OR ($2 = 'active' AND n.state = 'active')
           OR ($2 = 'overdue' AND n.state = 'active' AND n.due_at < now())
           OR ($2 = 'resolved' AND n.state = 'resolved')
           OR ($2 = 'today' AND n.state='active' AND (n.due_at AT TIME ZONE COALESCE((SELECT timezone FROM business_settings WHERE id=1),'Asia/Kolkata'))::date=(now() AT TIME ZONE COALESCE((SELECT timezone FROM business_settings WHERE id=1),'Asia/Kolkata'))::date)
           OR ($2 = 'upcoming' AND n.state='active' AND n.due_at>=now())
         )
       ORDER BY
         CASE n.severity WHEN 'urgent' THEN 1 WHEN 'warning' THEN 2 ELSE 3 END,
         n.due_at ASC NULLS LAST,
         n.created_at DESC
       LIMIT 100`,
      [req.staff!.id, filter,req.staff!.role],
    );

    const { rows: unreadRow } = await pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count
       FROM notifications n
       JOIN notification_recipients nr ON nr.notification_id = n.id
       WHERE nr.staff_id = $1 AND nr.read_at IS NULL AND n.state = 'active'
         AND (nr.snoozed_until IS NULL OR nr.snoozed_until<=now())
         AND ($2='owner' OR $2='counter' AND n.event_type NOT IN ('supplier_payment_due','dress_review','customer_refund_due')
           OR $2='tailor' AND n.source_table='custom_orders' AND n.event_type IN ('custom_trial','custom_delivery')
              AND EXISTS(SELECT 1 FROM custom_orders co WHERE co.id=n.source_id AND co.assigned_tailor_id=$1))`,
      [req.staff!.id,req.staff!.role],
    );

    res.json({
      notifications: rows,
      unreadCount: Number(unreadRow[0]!.count),
    });
  }),
);

notificationsRouter.patch("/rules/:id",requireRole("owner"),asyncHandler(async(req,res)=>{
  const body=z.object({leadTimeMinutes:z.number().int().min(0).max(43200),isEnabled:z.boolean(),recipientRoles:z.array(z.enum(["owner","counter","tailor"])).min(1)}).parse(req.body);
  const rule=await withTransaction(async c=>{
    const {rows}=await c.query("UPDATE notification_rules SET lead_time_minutes=$2,is_enabled=$3,recipient_roles=$4::text[],updated_at=now(),updated_by=$5 WHERE id=$1 RETURNING *",[req.params.id,body.leadTimeMinutes,body.isEnabled,body.recipientRoles,req.staff!.id]);
    if(!rows[0])throw new NotFoundError("Reminder rule not found");
    await writeAudit(c,{actorId:req.staff!.id,module:"m13",action:"update_reminder_rule",sourceTable:"notification_rules",sourceId:rows[0].id,changes:body});return rows[0];
  });res.json({rule});
}));

// Marking read NEVER resolves the underlying business task
notificationsRouter.post(
  "/:id/read",
  asyncHandler(async (req, res) => {
    await pool.query(
      `UPDATE notification_recipients
       SET read_at = COALESCE(read_at, now())
       WHERE notification_id = $1 AND staff_id = $2`,
      [req.params.id, req.staff!.id],
    );
    res.json({ ok: true });
  }),
);

// Snoozing NEVER changes the booking deadline or stops overdue status
notificationsRouter.post(
  "/:id/snooze",
  asyncHandler(async (req, res) => {
    const body = z.object({ snoozedUntil: z.string().datetime() }).parse(req.body);
    await pool.query(
      `UPDATE notification_recipients
       SET snoozed_until = $3::timestamptz
       WHERE notification_id = $1 AND staff_id = $2`,
      [req.params.id, req.staff!.id, body.snoozedUntil],
    );
    res.json({ ok: true });
  }),
);

notificationsRouter.get(
  "/health",
  requireRole("owner", "counter"),
  asyncHandler(async (_req, res) => {
    const { rows } = await pool.query(
      `SELECT * FROM scheduler_runs ORDER BY started_at DESC LIMIT 5`,
    );
    const latest = rows[0] ?? null;
    const isStale =
      !latest ||
      Date.now() - new Date(latest.started_at).getTime() >
        env.WORKER_HEARTBEAT_STALE_SECONDS * 1000;
    res.json({
      healthy: Boolean(latest && latest.health_status === "ok" && !isStale),
      isStale,
      latest,
      recentRuns: rows,
    });
  }),
);

notificationsRouter.get(
  "/rules",
  requireRole("owner"),
  asyncHandler(async (_req, res) => {
    const { rows } = await pool.query(`SELECT * FROM notification_rules ORDER BY event_type ASC`);
    res.json({ rules: rows });
  }),
);
