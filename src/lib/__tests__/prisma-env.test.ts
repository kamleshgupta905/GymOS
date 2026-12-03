import { getRuntimeDatabaseUrl, getDirectDatabaseUrl } from "../prisma-env";
const previous = { ...process.env };
afterEach(() => {
  process.env = { ...previous };
});
it("uses transaction pooling and bounds connections for serverless Supabase clients", () => {
  process.env.DATABASE_URL =
    "postgresql://role.project:p%40ss@aws-1-ap-south-1.pooler.supabase.com:5432/postgres?connection_limit=10\\n";
  process.env.DIRECT_DATABASE_URL =
    "postgresql://admin:private@db.example.com:5432/postgres";
  const url = new URL(getRuntimeDatabaseUrl()!);
  expect(url.port).toBe("6543");
  expect(url.searchParams.get("connection_limit")).toBe("2");
  expect(url.searchParams.get("pgbouncer")).toBe("true");
  expect(url.password).toBe("p%40ss");
  expect(getDirectDatabaseUrl()).toBe(process.env.DIRECT_DATABASE_URL);
});
it("preserves a deliberately smaller pool and leaves direct/non-pooler URLs alone", () => {
  process.env.DATABASE_URL =
    "postgresql://role:secret@aws-1-ap-south-1.pooler.supabase.com:6543/postgres?connection_limit=1";
  expect(
    new URL(getRuntimeDatabaseUrl()!).searchParams.get("connection_limit"),
  ).toBe("1");
  process.env.DATABASE_URL =
    "postgresql://role:secret@localhost:5432/gymos_test";
  expect(getRuntimeDatabaseUrl()).toBe(process.env.DATABASE_URL);
});
it("replaces invalid or unbounded pool sizes", () => {
  for (const limit of ["0", "-1", "nonsense"]) {
    process.env.DATABASE_URL = `postgresql://role:secret@pooler.example.com:6543/app?connection_limit=${limit}`;
    expect(
      new URL(getRuntimeDatabaseUrl()!).searchParams.get("connection_limit"),
    ).toBe("2");
  }
});
