import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

test("username recovery migration restricts access to service_role, cascades deletes and rate-limits", async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create schema private;
      create table auth.users(id uuid primary key);
      insert into auth.users values
        ('00000000-0000-4000-8000-00000000000a'), ('00000000-0000-4000-8000-00000000000b');`);
    await db.exec(
      await readFile(
        new URL(
          "../supabase/migrations/20261128120000_username_security_recovery.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    const a = "00000000-0000-4000-8000-00000000000a";

    await db.exec("set role service_role");
    await db.query("select public.set_account_recovery($1, $2, $3, $4)", [
      a,
      "alex_99",
      "first_pet",
      "pbkdf2_sha256$100000$salt$hash",
    ]);
    const found = (await db.query("select * from public.get_account_recovery($1)", ["alex_99"]))
      .rows[0];
    assert.equal(found.user_id, a);
    assert.equal(found.question_id, "first_pet");

    const attempt = async (key) =>
      (
        await db.query("select public.record_password_reset_attempt($1, $2, $3) as allowed", [
          key,
          5,
          3600,
        ])
      ).rows[0].allowed;
    for (let i = 0; i < 5; i++) assert.equal(await attempt("r-user:alex_99"), true);
    assert.equal(await attempt("r-user:alex_99"), false);

    for (const role of ["anon", "authenticated"]) {
      await db.exec(`reset role; set role ${role}`);
      await assert.rejects(
        db.query("select * from public.get_account_recovery($1)", ["alex_99"]),
        /permission denied/,
      );
      await assert.rejects(attempt("r-user:alex_99"), /permission denied/);
    }

    await db.exec("reset role");
    await db.query("delete from auth.users where id = $1", [a]);
    assert.equal(
      (await db.query("select count(*)::int as n from private.account_recovery")).rows[0].n,
      0,
      "deleting auth.users cascades private.account_recovery",
    );
  } finally {
    await db.close();
  }
});
