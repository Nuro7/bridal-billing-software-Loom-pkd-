import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";

type Sample = { at: number; route: string; status: number; ms: number };
const windowMs = 15 * 60_000;
export const slowMs = 1000;

export function createDiagnostics() {
  const samples: Sample[] = [];
  function prune(now: number) {
    while (samples.length && samples[0]!.at <= now - windowMs) samples.shift();
  }
  function record(sample: Sample) {
    prune(sample.at);
    if (samples.length >= 2000) samples.shift();
    samples.push(sample);
  }
  function snapshot(now = Date.now()) {
    prune(now);
    const groups = new Map<string, { route: string; requests: number; rejected: number; errors: number; slow: number }>();
    for (const sample of samples) {
      const row = groups.get(sample.route) ?? { route: sample.route, requests: 0, rejected: 0, errors: 0, slow: 0 };
      row.requests++;
      if (sample.status >= 500) row.errors++;
      else if (sample.status >= 400) row.rejected++;
      if (sample.ms >= slowMs) row.slow++;
      groups.set(sample.route, row);
    }
    return { requests: samples.length, routes: [...groups.values()] };
  }
  return { record, snapshot };
}

export const diagnostics = createDiagnostics();
export const observeApi: RequestHandler = (req, res, next) => {
  const started = performance.now();
  const id = randomUUID();
  res.setHeader("X-Request-ID", id);
  function finish() {
    res.off("finish", finish);
    res.off("close", finish);
    const pattern = req.route?.path;
    const route = typeof pattern === "string" ? (req.baseUrl || res.locals.apiMount || "") + pattern : "Unmatched or pre-routing";
    const ms = Math.round(performance.now() - started);
    const status = res.writableFinished ? res.statusCode : 499;
    const sample = { at: Date.now(), route: req.method + " " + route, status, ms };
    diagnostics.record(sample);
    if (status >= 400 || ms >= slowMs || !["GET","HEAD","OPTIONS"].includes(req.method)) {
      console.info(JSON.stringify({ event: "api_request", requestId: id, ...sample }));
    }
  }
  res.once("finish", finish);
  res.once("close", finish);
  next();
};
