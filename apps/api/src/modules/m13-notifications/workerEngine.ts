import { pool, withTransaction, type DbClient } from "../../shared/db/client.js";
import { env } from "../../shared/env.js";

type Condition = {
  key: string; type: string; table: string; id: string; revision: number;
  link: string; summary: string; deadline: Date; severity: "info" | "warning" | "urgent";
  assignedTailor?: string | null;
};
type Rule = { id: string; event_type: string; lead_time_minutes: number; recipient_roles: string[]; is_enabled: boolean };

async function notify(client: DbClient, c: Condition, rule: Rule) {
  const roles = rule.recipient_roles.filter(r =>
    ["supplier_payment_due","dress_review","customer_refund_due"].includes(c.type) ? r === "owner" :
    c.type === "customer_payment_due" ? ["owner","counter"].includes(r) :
    c.table === "custom_orders" ? ["owner","counter","tailor"].includes(r) : ["owner","counter"].includes(r));
  const { rows } = await client.query(
    `INSERT INTO notifications(condition_key,event_type,severity,source_table,source_id,source_revision,source_link,summary_text,due_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT(condition_key) WHERE state='active' DO UPDATE
     SET severity=EXCLUDED.severity,summary_text=EXCLUDED.summary_text,due_at=EXCLUDED.due_at,
         source_revision=EXCLUDED.source_revision,source_link=EXCLUDED.source_link,updated_at=now()
     RETURNING id`, [c.key,c.type,c.severity,c.table,c.id,c.revision,c.link,c.summary,c.deadline],
  );
  const id = rows[0].id;
  // Remove obsolete recipients on role/assignment changes; never leak another tailor's work.
  await client.query(
    `DELETE FROM notification_recipients nr WHERE nr.notification_id=$1 AND NOT EXISTS
       (SELECT 1 FROM staff s WHERE s.id=nr.staff_id AND s.is_active AND s.role=ANY($2::text[])
        AND (s.role<>'tailor' OR s.id=$3::uuid))`, [id,roles,c.assignedTailor ?? null],
  );
  await client.query(
    `INSERT INTO notification_recipients(notification_id,staff_id)
     SELECT $1,s.id FROM staff s WHERE s.is_active AND s.role=ANY($2::text[])
       AND (s.role<>'tailor' OR s.id=$3::uuid)
     ON CONFLICT(notification_id,staff_id) DO NOTHING`, [id,roles,c.assignedTailor ?? null],
  );
}

export async function publishOutbox(batchSize = env.WORKER_BATCH_SIZE): Promise<number> {
  return withTransaction(async client => {
    const lock = await client.query("SELECT pg_try_advisory_xact_lock(41013,1) AS acquired");
    if (!lock.rows[0].acquired) return 0;
    const { rows: events } = await client.query(
      `SELECT * FROM event_outbox WHERE publish_state IN ('pending','failed') AND next_retry_at<=now()
       AND attempt_count<10 ORDER BY occurred_at LIMIT $1 FOR UPDATE SKIP LOCKED`, [batchSize],
    );
    for (const event of events) {
      await client.query("SAVEPOINT one_event");
      try {
        if (event.event_type === "rental_booked") {
          const { rows } = await client.query(
            `SELECT r.*,p.piece_code FROM rentals r JOIN rental_pieces p ON p.id=r.piece_id WHERE r.id=$1`, [event.source_id]);
          const rental = rows[0];
          const rule = (await client.query("SELECT * FROM notification_rules WHERE event_type='rental_booked' AND is_enabled")).rows[0];
          if (rental?.status === "reserved" && rental.schedule_revision === event.source_revision && rule) {
            await notify(client, {
              key:`rental_booked:${rental.id}:v${rental.schedule_revision}`,type:"rental_booked",table:"rentals",id:rental.id,
              revision:rental.schedule_revision,link:`/rentals?booking=${rental.id}`,
              summary:`Booking ${rental.booking_number}: prepare ${rental.piece_code}`,deadline:rental.scheduled_pickup_at,severity:"info",
            }, rule);
          }
        }
        await client.query("UPDATE event_outbox SET publish_state='published',published_at=now(),attempt_count=attempt_count+1,last_error=NULL WHERE id=$1",[event.id]);
        await client.query("RELEASE SAVEPOINT one_event");
      } catch (error) {
        // PostgreSQL errors abort the transaction until a savepoint rollback.
        await client.query("ROLLBACK TO SAVEPOINT one_event");
        await client.query(
          `UPDATE event_outbox SET publish_state='failed',attempt_count=attempt_count+1,
           next_retry_at=now()+make_interval(secs=>LEAST(3600,15*power(2,attempt_count)::int)),last_error=$2 WHERE id=$1`,
          [event.id,error instanceof Error ? error.message : String(error)]);
        await client.query("RELEASE SAVEPOINT one_event");
      }
    }
    return events.length;
  });
}

export async function reconcileOverdueAndResolved(): Promise<number> {
  return withTransaction(async client => {
    const lock = await client.query("SELECT pg_try_advisory_xact_lock(41013,2) AS acquired");
    if (!lock.rows[0].acquired) return 0;
    const now = Date.now();
    const rules = new Map<string,Rule>((await client.query("SELECT * FROM notification_rules")).rows.map(r => [r.event_type,r]));
    const conditions: Condition[] = [];
    function add(type: string, table: string, row: any, deadline: Date | string | null, summary: string, link: string,
      severity: Condition["severity"] = "info", suffix = "") {
      if (!deadline || !rules.get(type)?.is_enabled) return;
      conditions.push({key:`${type}:${row.id}${suffix}`,type,table,id:row.id,revision:Number(row.schedule_revision ?? row.version ?? 1),
        deadline:new Date(deadline),summary,link,severity,assignedTailor:row.assigned_tailor_id});
    }
    const rentals = (await client.query(
      `SELECT r.*,p.piece_code,p.maintenance_state FROM rentals r JOIN rental_pieces p ON p.id=r.piece_id
       WHERE r.status IN ('reserved','picked_up','returned') ORDER BY r.id`)).rows;
    for (const r of rentals) {
      const link = `/rentals?booking=${r.id}`;
      if (r.status === "reserved") {
        const missed = r.scheduled_pickup_at.getTime() < now;
        add(missed ? "pickup_missed" : "pickup_approaching","rentals",r,r.scheduled_pickup_at,
          `${missed ? "Pickup missed" : "Pickup due"}: ${r.piece_code} (${r.booking_number})`,link,missed ? "warning" : "info");
        const previousOut = rentals.some(other => other.piece_id===r.piece_id && other.id!==r.id && other.status==="picked_up" && other.scheduled_return_at.getTime()<now);
        if (previousOut || ["cleaning","repair","retired"].includes(r.maintenance_state)) {
          add("booking_at_risk","rentals",r,r.scheduled_pickup_at,`Check readiness of ${r.piece_code} before ${r.booking_number}`,link,"urgent");
        }
      }
      if (r.status === "picked_up") {
        const overdue = r.scheduled_return_at.getTime() < now;
        add(overdue ? "return_overdue" : "return_approaching","rentals",r,r.scheduled_return_at,
          `${overdue ? "Return overdue" : "Return due"}: ${r.piece_code} (${r.booking_number})`,link,overdue ? "urgent" : "info");
      }
      if (r.status === "returned") add("deposit_settlement_pending","rentals",r,r.actual_return_at,
        `Inspect and settle deposit: ${r.booking_number}`,link,"warning");
    }
    // Complete monetary source view includes approved deposit deductions, credits and refunds.
    const due = (await client.query(
      `SELECT b.*,COALESCE(r.id,s.id,c.id) AS id,
              COALESCE(r.payment_due_at,s.payment_due_at,c.payment_due_at) AS due_at,
              CASE WHEN r.id IS NOT NULL THEN 'rentals' WHEN s.id IS NOT NULL THEN 'sales' ELSE 'custom_orders' END AS source_table,
              COALESCE(r.booking_number,c.order_number,'Retail invoice') AS label,
              COALESCE(r.schedule_revision,c.schedule_revision,1) AS schedule_revision
       FROM source_balances b LEFT JOIN rentals r ON r.id=b.rental_id LEFT JOIN sales s ON s.id=b.sale_id
       LEFT JOIN custom_orders c ON c.id=b.custom_order_id
       WHERE b.due_paise>0 OR b.credit_paise>0`)).rows;
    for (const d of due) add(Number(d.credit_paise)>0?"customer_refund_due":"customer_payment_due",d.source_table,d,Number(d.credit_paise)>0?"2000-01-01T00:00:00Z":d.due_at,`${Number(d.credit_paise)>0?"Review customer refund":"Customer payment due"}: ${d.label}`,
      d.source_table==="rentals" ? `/rentals?booking=${d.id}` : d.source_table==="sales" ? `/billing?sale=${d.id}` : `/custom-orders?order=${d.id}`,
      d.due_at && d.due_at.getTime()<now ? "warning" : "info");

    const custom = (await client.query("SELECT * FROM custom_orders WHERE stage NOT IN ('delivered','cancelled')")).rows;
    for (const order of custom) {
      const link = `/custom-orders?order=${order.id}`;
      if (["confirmed","cutting","stitching","trial"].includes(order.stage)) add("custom_trial","custom_orders",order,order.trial_due_at,
        `Trial ${order.trial_due_at && order.trial_due_at.getTime()<now ? "needs review" : "due"}: ${order.order_number}`,link,
        order.trial_due_at && order.trial_due_at.getTime()<now ? "warning" : "info");
      add("custom_delivery","custom_orders",order,order.delivery_due_at,`Delivery ${order.delivery_due_at && order.delivery_due_at.getTime()<now ? "overdue" : "due"}: ${order.order_number}`,link,
        order.delivery_due_at && order.delivery_due_at.getTime()<now ? "urgent" : "info");
    }
    const care = (await client.query("SELECT c.*,p.piece_code FROM piece_care_records c JOIN rental_pieces p ON p.id=c.piece_id WHERE c.state='in_progress'")).rows;
    for (const c of care) add("care_deadline","piece_care_records",c,c.expected_ready_at,`Complete ${c.care_type}: ${c.piece_code}`,
      `/dresses/${c.piece_id}`,c.expected_ready_at && c.expected_ready_at.getTime()<now ? "warning" : "info");
    const purchases = (await client.query(
      `SELECT p.* FROM purchases p WHERE p.status='confirmed' AND p.payment_due_at IS NOT NULL
       AND p.total_paise>COALESCE((SELECT SUM(amount_paise) FROM supplier_allocations a WHERE a.purchase_id=p.id),0)`)).rows;
    for (const p of purchases) add("supplier_payment_due","purchases",p,p.payment_due_at,`Supplier payment due: ${p.invoice_number}`,`/purchases?purchase=${p.id}`,
      p.payment_due_at.getTime()<now ? "warning" : "info");
    const low = (await client.query(
      `SELECT v.id,v.sku AS label,v.version,COALESCE(b.quantity,0) AS quantity FROM variants v
       LEFT JOIN stock_balances b ON b.variant_id=v.id WHERE v.reorder_level_qty>0 AND COALESCE(b.quantity,0)<=v.reorder_level_qty
       UNION ALL SELECT m.id,m.material_code,m.version,COALESCE(b.quantity,0) FROM materials m
       LEFT JOIN stock_balances b ON b.material_id=m.id WHERE m.reorder_level_qty>0 AND COALESCE(b.quantity,0)<=m.reorder_level_qty`)).rows;
    for (const l of low) add("stock_low","stock_balances",l,"2000-01-01T00:00:00Z",`Low stock: ${l.label} (${l.quantity} remaining)`,"/products","warning");
    const reviews = (await client.query("SELECT t.*,p.piece_code FROM dress_review_tasks t JOIN rental_pieces p ON p.id=t.piece_id WHERE t.state<>'closed' AND t.follow_up_date IS NOT NULL")).rows;
    for (const r of reviews) add("dress_review","dress_review_tasks",r,r.follow_up_date,`Review ${r.piece_code}: ${r.reason}`,`/dresses/${r.piece_id}`,"info");

    const keys = conditions.map(c => c.key);
    await client.query(
      `UPDATE notifications SET state='resolved',resolved_at=now(),updated_at=now()
       WHERE state='active' AND event_type<>'rental_booked' AND NOT(condition_key=ANY($1::text[]))`, [keys]);
    // Booking announcements are source-state aware, including delayed outbox processing.
    await client.query(
      `UPDATE notifications n SET state='superseded',updated_at=now() WHERE n.state='active' AND n.event_type='rental_booked'
       AND NOT EXISTS(SELECT 1 FROM rentals r WHERE r.id=n.source_id AND r.status='reserved' AND r.schedule_revision=n.source_revision)`);

    const currentJobs = new Map<string,Condition>();
    for (const c of conditions) {
      const rule = rules.get(c.type)!;
      const firingAt = new Date(c.deadline.getTime()-rule.lead_time_minutes*60000);
      const key = `${c.key}:v${c.revision}:${firingAt.toISOString()}`;
      currentJobs.set(key,c);
      await client.query(
        `INSERT INTO scheduled_notifications(dedupe_key,rule_id,event_type,source_table,source_id,source_revision,due_at)
         VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(dedupe_key) DO NOTHING`,
        [key,rule.id,c.type,c.table,c.id,c.revision,firingAt]);
      // Resolve obsolete reminders without changing read status of still-current tasks.
      await client.query(
        `UPDATE notifications SET state='superseded',updated_at=now() WHERE condition_key=$1 AND state='active'
         AND (source_revision<>$2 OR due_at<>$3 OR $4::timestamptz>now())`,[c.key,c.revision,c.deadline,firingAt]);
    }
    await client.query(
      `UPDATE scheduled_notifications SET state='superseded',updated_at=now()
       WHERE state IN ('pending','failed','processing') AND NOT(dedupe_key=ANY($1::text[]))`,[[...currentJobs.keys()]]);
    const { rows: jobs } = await client.query(
      `SELECT * FROM scheduled_notifications WHERE due_at<=now() AND next_retry_at<=now()
       AND (state='pending' OR state='failed' AND attempt_count<10 OR state='processing' AND lease_until<now() OR state='fired')
       AND dedupe_key=ANY($1::text[]) ORDER BY due_at FOR UPDATE SKIP LOCKED`,[[...currentJobs.keys()]]);
    let fired = 0;
    for (const job of jobs) {
      const c = currentJobs.get(job.dedupe_key);
      if (!c) continue;
      await client.query("SAVEPOINT one_job");
      try {
        await notify(client,c,rules.get(c.type)!);
        await client.query("UPDATE scheduled_notifications SET state='fired',attempt_count=attempt_count+1,last_error=NULL,lease_until=NULL,updated_at=now() WHERE id=$1",[job.id]);
        await client.query("RELEASE SAVEPOINT one_job");
        fired++;
      } catch (error) {
        await client.query("ROLLBACK TO SAVEPOINT one_job");
        await client.query(
          `UPDATE scheduled_notifications SET state='failed',attempt_count=attempt_count+1,
           next_retry_at=now()+make_interval(secs=>LEAST(3600,15*power(2,LEAST(attempt_count,7))::int)),last_error=$2 WHERE id=$1`,
          [job.id,error instanceof Error ? error.message : String(error)]);
        await client.query("RELEASE SAVEPOINT one_job");
      }
    }
    return fired;
  });
}

export async function runWorkerTick(workerName="boutique-m13-worker") {
  const run = (await pool.query("INSERT INTO scheduler_runs(worker_name,health_status) VALUES($1,'running') RETURNING id",[workerName])).rows[0].id;
  try {
    const processed = await publishOutbox() + await reconcileOverdueAndResolved();
    const failures = Number((await pool.query(
      `SELECT (SELECT count(*) FROM event_outbox WHERE publish_state='failed')+
              (SELECT count(*) FROM scheduled_notifications WHERE state='failed') AS count`)).rows[0].count);
    const healthStatus = failures ? "degraded" as const : "ok" as const;
    await pool.query("UPDATE scheduler_runs SET completed_at=now(),watermark_at=now(),health_status=$2,processed_count=$3,error_summary=$4 WHERE id=$1",
      [run,healthStatus,processed,failures ? `${failures} background jobs need retry or review` : null]);
    return {processed,healthStatus};
  } catch(error) {
    await pool.query("UPDATE scheduler_runs SET completed_at=now(),health_status='failed',error_summary=$2 WHERE id=$1",[run,error instanceof Error ? error.message : String(error)]);
    throw error;
  }
}
