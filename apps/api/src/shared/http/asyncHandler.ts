import type { Request, Response, NextFunction, RequestHandler } from "express";
import { ZodError } from "zod";
import { AppError } from "../errors/index.js";

export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>,
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function getIdempotencyKey(req: Request): string | undefined {
  const header = req.header("Idempotency-Key") ?? req.header("X-Idempotency-Key");
  return header ? header.trim() : undefined;
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (err instanceof ZodError) {
    res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid request data",
        details: err.flatten(),
      },
    });
    return;
  }

  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
      },
    });
    return;
  }

  // Handle common PostgreSQL integrity errors cleanly
  const pgErr = err as { code?: string; constraint?: string; message?: string };
  if (pgErr?.code === "23P01") {
    res.status(409).json({
      error: {
        code: "RESERVATION_CONFLICT",
        message: "This physical dress is already reserved or out during the selected dates (including cleaning buffer).",
      },
    });
    return;
  }
  if (pgErr?.code === "23505") {
    res.status(409).json({
      error: {
        code: "DUPLICATE_RECORD",
        message: "A record with the same unique identifier already exists.",
        constraint: pgErr.constraint,
      },
    });
    return;
  }
  if (["22P02","22007","22008","23503"].includes(pgErr?.code ?? "")) {
    res.status(400).json({error:{code:"INVALID_REFERENCE",message:"Check the selected record, date, and entered values."}});
    return;
  }
  if (pgErr?.code === "23514") {
    res.status(400).json({
      error: {
        code: "CONSTRAINT_VIOLATION",
        message: "Operation violates a database constraint (e.g., negative stock or invalid value).",
        constraint: pgErr.constraint,
      },
    });
    return;
  }

  console.error(JSON.stringify({ event: "unhandled_api_error", requestId: res.getHeader("X-Request-ID"), databaseCode: /^[0-9A-Z]{5}$/.test(pgErr?.code ?? "") ? pgErr.code : undefined }));
  res.status(500).json({
    error: {
      code: "INTERNAL_ERROR",
      message: "An unexpected server error occurred.",
    },
  });
}
