import { readFileSync } from "node:fs";
import { join } from "node:path";
describe("additive member and worker migrations", () => {
  test.each(["20261202000100_member_worker_foundation", "20261202000200_member_notifications"])("%s preserves existing tenant constraints and records", migration => {
    const sql = readFileSync(join(process.cwd(), "prisma/migrations", migration, "migration.sql"), "utf8");
    expect(sql).not.toMatch(/DROP\s+(CONSTRAINT|TABLE|INDEX)|TRUNCATE|DELETE\s+FROM|DROP\s+DEFAULT/i);
    expect(sql).toMatch(/CREATE TABLE/);
  });
});
