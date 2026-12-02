"use strict";

/*
 * Read-only connection check for the Diya Gold & Diamonds database.
 *
 * Usage:  npm run db:check
 *
 * - Uses the same configuration path as the backend (api/backend-config.js + api/_db.js).
 * - Refuses Majlis-looking targets BEFORE connecting (host, database, user).
 * - Runs only SELECT statements inside a READ ONLY transaction that is rolled back,
 *   so database contents cannot be modified.
 * - Prints host, database and user names only. Never prints passwords or connection strings.
 */

function redact(message, secrets) {
    let text = String(message || "");
    text = text.replace(/postgres(?:ql)?:\/\/\S+/gi, "<connection string redacted>");
    for (const secret of secrets) {
        if (secret && secret.length >= 3) text = text.split(secret).join("<redacted>");
    }
    return text;
}

async function main() {
    const { Pool } = require("pg");
    const { loadBackendConfig } = require("../api/backend-config");
    const { createPool, describeConnectionTarget, assertNotMajlisTarget, DIYA_CAMPAIGN_ID } = require("../api/_db");

    const config = loadBackendConfig(require("dotenv"), process.env);
    const source = config.databaseUrlVariable || "DB_* local settings";
    const target = describeConnectionTarget(config.connectionString, process.env);

    let urlPassword = "";
    try { urlPassword = config.connectionString ? decodeURIComponent(new URL(config.connectionString).password) : ""; } catch { /* ignore */ }
    const secrets = [urlPassword, process.env.DB_PASSWORD];

    console.log("[Diya DB Check] Environment file     :", config.envFile);
    console.log("[Diya DB Check] Connection source    :", source);
    if (!config.connectionString && !process.env.DB_PASSWORD && !process.env.DB_NAME) {
        console.log("[Diya DB Check] RESULT: NOT CONFIGURED - no DATABASE_URL / POSTGRES_URL (or DB_*) found in .env.");
        process.exitCode = 2;
        return;
    }
    if (target.unparsable) {
        console.log("[Diya DB Check] RESULT: FAILED - the connection string could not be parsed (value not shown).");
        process.exitCode = 1;
        return;
    }
    console.log("[Diya DB Check] Configured host      :", target.host);
    console.log("[Diya DB Check] Configured database  :", target.database);
    console.log("[Diya DB Check] Configured user      :", target.user);

    assertNotMajlisTarget(config.connectionString, process.env); // throws before connecting
    console.log("[Diya DB Check] Majlis name check    : PASS (host, database and user do not contain \"majlis\")");

    // Record which SCRAM mechanism is negotiated (SCRAM-SHA-256-PLUS = channel binding).
    let authMechanism = "(not SCRAM)";
    try {
        const sasl = require("pg/lib/crypto/sasl");
        const originalStart = sasl.startSession;
        sasl.startSession = function () {
            const session = originalStart.apply(this, arguments);
            authMechanism = session.mechanism;
            return session;
        };
    } catch { authMechanism = "(unknown)"; }

    const pool = createPool(Pool, config.connectionString, process.env);
    const client = await pool.connect();
    try {
        // Client-side TLS: the encryption that protects the connection from this machine.
        const stream = client.connection.stream;
        const tlsInfo = { encrypted: Boolean(stream && stream.encrypted) };
        if (tlsInfo.encrypted) {
            const cert = stream.getPeerCertificate();
            tlsInfo.protocol = stream.getProtocol();
            tlsInfo.chainTrusted = stream.authorized === true;
            tlsInfo.hostnameMatch = Boolean(cert && cert.subject) && !require("tls").checkServerIdentity(target.host, cert);
            tlsInfo.issuer = cert && cert.issuer ? (cert.issuer.O || cert.issuer.CN) : "unknown";
        }

        await client.query("BEGIN TRANSACTION READ ONLY");
        const info = (await client.query(`
            SELECT current_database() AS database_name,
                   current_user       AS user_name,
                   split_part(version(), ' ', 2) AS server_version,
                   current_setting('transaction_read_only') AS read_only,
                   COALESCE((SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()), false) AS ssl
        `)).rows[0];
        const schema = (await client.query(`
            SELECT to_regclass('public.claims') IS NOT NULL            AS has_claims,
                   to_regclass('public.campaign_identity') IS NOT NULL AS has_identity,
                   (SELECT count(*)::int FROM information_schema.tables
                     WHERE table_schema = 'public') AS public_tables
        `)).rows[0];
        let marker = false;
        if (schema.has_identity) {
            marker = (await client.query(
                "SELECT 1 FROM public.campaign_identity WHERE campaign = $1", [DIYA_CAMPAIGN_ID]
            )).rows.length === 1;
        }
        await client.query("ROLLBACK");

        const serverMajlis = /majlis/i.test(info.database_name) || /majlis/i.test(info.user_name);
        console.log("[Diya DB Check] Connected            : YES");
        console.log("[Diya DB Check] Server database      :", info.database_name);
        console.log("[Diya DB Check] Server user          :", info.user_name);
        console.log("[Diya DB Check] PostgreSQL version   :", info.server_version);
        console.log("[Diya DB Check] TLS (this machine)   :", tlsInfo.encrypted ? `yes, ${tlsInfo.protocol}` : "NO");
        if (tlsInfo.encrypted) {
            console.log("[Diya DB Check] Certificate chain    :", tlsInfo.chainTrusted ? `trusted (issuer: ${tlsInfo.issuer})` : "NOT TRUSTED");
            console.log("[Diya DB Check] Hostname verified    :", tlsInfo.hostnameMatch ? "yes" : "NO");
        }
        console.log("[Diya DB Check] Auth mechanism       :", authMechanism,
            authMechanism === "SCRAM-SHA-256-PLUS" ? "(channel binding)" : "");
        console.log("[Diya DB Check] Server-side SSL      :", info.ssl ? "yes" : "no",
            "(informational: on Neon this is the internal pooler-to-database hop)");
        console.log("[Diya DB Check] Read-only session    :", info.read_only === "on" ? "yes (no changes possible)" : "NO");
        console.log("[Diya DB Check] Server Majlis check  :", serverMajlis ? "FAIL" : "PASS");
        console.log("[Diya DB Check] Tables in public     :", schema.public_tables);
        console.log("[Diya DB Check] claims table         :", schema.has_claims ? "exists" : "not yet created");
        console.log("[Diya DB Check] Diya identity marker :", marker ? "present" : "not yet created");

        const isLocal = ["localhost", "127.0.0.1", "::1"].includes(String(target.host).toLowerCase());
        const tlsVerified = isLocal || (tlsInfo.encrypted && tlsInfo.chainTrusted && tlsInfo.hostnameMatch);
        if (!tlsVerified) {
            console.log("[Diya DB Check] RESULT: STOP - the remote connection is not fully TLS-verified.");
            process.exitCode = 1;
        } else if (serverMajlis) {
            console.log("[Diya DB Check] RESULT: STOP - the server reports a Majlis database/user.");
            process.exitCode = 1;
        } else if (schema.has_claims && !marker) {
            console.log("[Diya DB Check] RESULT: STOP - a claims table exists without the Diya marker (another campaign's database?).");
            process.exitCode = 1;
        } else if (schema.public_tables === 0) {
            console.log("[Diya DB Check] RESULT: OK - connected to an empty database, ready for migration (not run).");
        } else if (marker) {
            console.log("[Diya DB Check] RESULT: OK - Diya schema already present.");
        } else {
            console.log("[Diya DB Check] RESULT: REVIEW - connected, but the public schema already has other tables.");
        }
    } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* ignore */ }
        throw error;
    } finally {
        client.release();
        await pool.end();
    }
}

main().catch(error => {
    const secrets = [process.env.DB_PASSWORD];
    try {
        const url = process.env.POSTGRES_URL || process.env.DATABASE_URL;
        if (url) secrets.push(decodeURIComponent(new URL(url).password));
    } catch { /* ignore */ }
    console.error("[Diya DB Check] RESULT: FAILED -", error.code ? `[${error.code}]` : "", redact(error.message, secrets));
    process.exitCode = 1;
});
