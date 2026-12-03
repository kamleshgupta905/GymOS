import { NextResponse } from "next/server";

/** Mutable authenticated data must refetch after a write; SWR and server caches handle deduplication. */
export function cachedJson<T>(data: T, init?: ResponseInit): NextResponse {
  return noStoreJson(data, init);
}

/** No-cache JSON for frequently mutating dashboard payloads. */
export function noStoreJson<T>(data: T, init?: ResponseInit): NextResponse {
  const headers = new Headers(init?.headers);
  headers.set("Cache-Control", "no-store, max-age=0");
  return NextResponse.json(data, { ...init, headers });
}
