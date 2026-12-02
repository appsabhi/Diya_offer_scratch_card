"use strict";

/*
 * Applies db/migrations/*.sql to the Diya Gold & Diamonds database.
 *
 * Usage (after configuring the separate Diya DATABASE_URL / POSTGRES_URL in .env):
 *   npm run db:migrate -- --confirm-diya
 *
 * Safety:
 *  - Refuses to run without --confirm-diya.
 *  - Refuses any target whose host, database name or user mentions "majlis".
 *  - Refuses a database that already has a claims table but no Diya identity
 *    marker (that database belongs to another campaign).
 *  - Prints only host and database name, never credentials or connection strings.
 */

const fs = require("node:fs");
const path = require("node:path");

async function main() {
    if (!process.argv.includes("--confirm-diya")) {
        console.error("Refusing to run. Re-run with --confirm-diya once the separate Diya database is configured.");
        process.exitCode = 1;
        return;
    }

    const { Pool } = require("pg");
    const { loadBackendConfig } = require("../api/backend-config");
    const { createPool, describeConnectionTarget, DIYA_CAMPAIGN_ID } = require("../api/_db");

    const config = loadBackendConfig(require("dotenv"), process.env);
    const target = describeConnectionTarget(config.connectionString, process.env);
    console.log(`[Diya Migrate] Target host: ${target.host || "(unknown)"} | database: ${target.database || "(unknown)"}`);

    const pool = createPool(Pool, config.connectionString, process.env);
    try {
        const { rows } = await pool.query(`
            SELECT
                to_regclass('public.claims') IS NOT NULL AS has_claims,
                to_regclass('public.campaign_identity') IS NOT NULL AS has_identity
        `);
        const { has_claims: hasClaims, has_identity: hasIdentity } = rows[0];

        if (hasIdentity) {
            const marker = await pool.query(
                "SELECT 1 FROM public.campaign_identity WHERE campaign = $1",
                [DIYA_CAMPAIGN_ID]
            );
            if (marker.rows.length === 0) {
                throw new Error("This database is marked for a different campaign. Aborting.");
            }
        } else if (hasClaims) {
            throw new Error("This database already has a claims table without the Diya marker. Aborting.");
        }

        const dir = path.join(__dirname, "..", "db", "migrations");
        const files = fs.readdirSync(dir).filter(name => name.endsWith(".sql")).sort();
        for (const file of files) {
            console.log(`[Diya Migrate] Applying ${file}`);
            await pool.query(fs.readFileSync(path.join(dir, file), "utf8"));
        }
        console.log("[Diya Migrate] Done.");
    } finally {
        await pool.end();
    }
}

main().catch(error => {
    // Print only the message; pg error objects can include connection details.
    console.error("[Diya Migrate] Failed:", error.message);
    process.exitCode = 1;
});
