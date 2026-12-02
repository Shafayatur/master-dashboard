import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { assertReadOnlySql } from '@/lib/sql/guard';
import { loadTaxCertificate } from './tax-certificate';
import type { QueryFn } from './sql-filters';

let db: PGlite;
const q: QueryFn = async (sql, params = []) => {
  assertReadOnlySql(sql);
  return (await db.query(sql, params)).rows as Record<string, unknown>[];
};

beforeAll(async () => {
  db = new PGlite();
  await db.exec(readFileSync(path.join(process.cwd(), 'db/fixtures/schema.sql'), 'utf8'));
  await db.exec(`
    INSERT INTO "user" (id, "userType", name) VALUES (1, 'investor', 'Test Investor');
    INSERT INTO products (id, name, "productDuration") VALUES (1, 'A', '6 Months');
    INSERT INTO "order" (id, status, "totalAmount", "investmentDate", "userId", "productId") VALUES
      (1, 'closed', 100000, '2024-01-01', 1, 1),
      (2, 'invested', 40000, '2025-07-02', 1, 1);
    INSERT INTO returns (id, "date", amount, "paymentMethod", status, "orderId") VALUES
      (1, '2025-07-01 20:00:00', 40000, 'reinvest', 'completed', 1),
      (2, '2025-07-02 12:00:00', 70000, 'cash', 'completed', 1);
    INSERT INTO deposits (id, "date", "depositDate", amount, "paymentMethod", status, "orderId") VALUES
      (1, '2025-07-02 03:00:00', '2025-07-02 03:00:00', 40000, 'reinvest', 'approved', 2);
  `);
});

describe('loadTaxCertificate', () => {
  it('groups same-day returns by Dhaka date and separates cash from reinvested principal', async () => {
    const certificate = await loadTaxCertificate(q, 1, '2025-2026', '2026-10-14');

    expect(certificate).toMatchObject({
      principalWithdrawn: 60000,
      profitWithdrawn: 10000,
      closingBalance: 40000,
      checkShouldBe0: 0,
    });
  });
});
