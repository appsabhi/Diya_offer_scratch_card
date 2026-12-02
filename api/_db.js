"use strict";

/*
 * Shared PostgreSQL helpers for the Diya Gold & Diamonds campaign backend.
 *
 * The leading underscore keeps Vercel from exposing this file as an API route.
 *
 * Safety rules enforced here:
 *  1. The Diya campaign must use its own database. A connection target whose
 *     database name, host or user mentions "majlis" is refused before any
 *     connection is attempted.
 *  2. Claim writes only proceed when the connected database carries the Diya
 *     campaign identity marker created by db/migrations/001_create_diya_claims.sql.
 *  3. Connection strings and credentials are never logged or returned.
 */

const DIYA_CAMPAIGN_ID = "diya-gold-and-diamonds";
const DEFAULT_LOCAL_DATABASE = "diya_scratchcard";
const BLOCKED_TARGET_PATTERN = /majlis/i;

function describeConnectionTarget(connectionString, env = process.env) {
    if (connectionString) {
        try {
            const url = new URL(connectionString);
            return {
                host: url.hostname,
                database: decodeURIComponent(url.pathname.replace(/^\//, "")),
                user: decodeURIComponent(url.username)
            };
        } catch {
            return { host: "", database: "", user: "", unparsable: true };
        }
    }
    return {
        host: env.DB_HOST || "127.0.0.1",
        database: env.DB_NAME || DEFAULT_LOCAL_DATABASE,
        user: env.DB_USER || "postgres"
    };
}

function assertNotMajlisTarget(connectionString, env = process.env) {
    const target = describeConnectionTarget(connectionString, env);
    const parts = [target.host, target.database, target.user];
    if (parts.some(part => BLOCKED_TARGET_PATTERN.test(String(part || "")))) {
        throw new Error(
            "Refusing to connect: the configured database looks like the Arabian Majlis database. " +
            "Configure a separate Diya Gold & Diamonds database (DATABASE_URL / POSTGRES_URL / DB_NAME)."
        );
    }
    return target;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
// sslmode values that would skip encryption or certificate/hostname verification.
const INSECURE_SSLMODES = new Set(["disable", "allow", "no-verify"]);
const LIBPQ_UNVERIFIED_SSLMODES = new Set(["prefer", "require", "verify-ca"]);

/**
 * TLS settings for a connection string.
 * - Local hosts: no TLS (local development database).
 * - Remote hosts (e.g. Neon): TLS with certificate-chain AND hostname verification,
 *   plus SCRAM channel binding (SCRAM-SHA-256-PLUS) when the server offers it.
 *   Connection strings that would disable verification are refused.
 * Note: node-postgres applies `sslmode` from the URL on top of these options, so a
 * URL with sslmode=verify-full (recommended) yields full verification either way.
 */
function resolveTlsOptions(connectionString) {
    let url;
    try {
        url = new URL(connectionString);
    } catch {
        // Never echo the (secret) connection string.
        throw new Error("The database connection string could not be parsed.");
    }
    const host = url.hostname.toLowerCase();
    if (LOCAL_HOSTS.has(host)) return { ssl: false };

    const sslmode = (url.searchParams.get("sslmode") || "").toLowerCase();
    const libpqCompat = (url.searchParams.get("uselibpqcompat") || "").toLowerCase() === "true";
    if (INSECURE_SSLMODES.has(sslmode) || (libpqCompat && LIBPQ_UNVERIFIED_SSLMODES.has(sslmode))) {
        throw new Error(
            `Refusing to connect: sslmode=${sslmode}${libpqCompat ? " with uselibpqcompat=true" : ""} would skip ` +
            "TLS certificate/hostname verification for a remote database. Use sslmode=verify-full."
        );
    }
    return { ssl: { rejectUnauthorized: true }, enableChannelBinding: true };
}

function createPool(Pool, connectionString, env = process.env) {
    assertNotMajlisTarget(connectionString, env);

    if (connectionString) {
        return new Pool({
            connectionString,
            ...resolveTlsOptions(connectionString)
        });
    }

    return new Pool({
        host: env.DB_HOST || "127.0.0.1",
        port: parseInt(env.DB_PORT || "5432", 10),
        database: env.DB_NAME || DEFAULT_LOCAL_DATABASE,
        user: env.DB_USER || "postgres",
        password: env.DB_PASSWORD || "",
        client_encoding: "UTF8"
    });
}

const CAMPAIGN_IDENTITY_QUERY = `
    SELECT campaign
    FROM public.campaign_identity
    WHERE campaign = $1
    LIMIT 1
`;

/**
 * Returns a function that resolves true only when the connected database is
 * the Diya campaign database. A positive result is cached per pool; a negative
 * result is re-checked next time so a freshly migrated database starts working
 * without a restart.
 */
function createCampaignDatabaseCheck(pool) {
    let verified = false;
    return async function isDiyaCampaignDatabase() {
        if (verified) return true;
        try {
            const result = await pool.query(CAMPAIGN_IDENTITY_QUERY, [DIYA_CAMPAIGN_ID]);
            verified = result.rows.length === 1;
        } catch {
            verified = false;
        }
        return verified;
    };
}

function sendDatabaseNotReady(res) {
    return res.status(503).json({
        success: false,
        error: "CAMPAIGN_DATABASE_NOT_READY",
        message: "The campaign database is not configured yet. Please try again later."
    });
}

module.exports = {
    DIYA_CAMPAIGN_ID,
    DEFAULT_LOCAL_DATABASE,
    assertNotMajlisTarget,
    createCampaignDatabaseCheck,
    createPool,
    describeConnectionTarget,
    resolveTlsOptions,
    sendDatabaseNotReady
};
