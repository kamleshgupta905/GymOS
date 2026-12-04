import { Prisma } from "@prisma/client";
import type { NextResponse } from "next/server";
import { ApiErrors } from "@/lib/api-handler";

/** Map known Prisma request errors to API responses; return null if not applicable. */
export function mapPrismaKnownError(error: unknown): NextResponse | null {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
    return null;
  }
  if (error.code === "P2002") {
    const rawTarget = error.meta?.target;
    const targets = Array.isArray(rawTarget)
      ? rawTarget.map((v) => String(v).toLowerCase())
      : typeof rawTarget === "string"
        ? [rawTarget.toLowerCase()]
        : [];
    if (targets.some((t) => t.includes("phone"))) {
      return ApiErrors.duplicate("A member with this phone number already exists in this gym");
    }
    if (targets.some((t) => t.includes("email"))) {
      return ApiErrors.duplicate("An account with this email already exists");
    }
    if (targets.some((t) => t.includes("slug"))) {
      return ApiErrors.duplicate("This URL slug is already in use");
    }
    return ApiErrors.duplicate("A record with this value already exists");
  }
  if (error.code === "P2003") {
    return ApiErrors.badRequest("Selected plan or related record is no longer valid. Please refresh and retry.");
  }
  if (error.code === "P2000") {
    return ApiErrors.validationError("One of the entered fields exceeds maximum allowed length");
  }
  if (error.code === "P2023") {
    return ApiErrors.badRequest("Invalid record identifier format");
  }
  if (error.code === "P2025") {
    return ApiErrors.notFound("Record");
  }
  return null;
}
