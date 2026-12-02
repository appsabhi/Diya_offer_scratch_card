"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
    DIYA_CAMPAIGN_ID,
    assertNotMajlisTarget,
    createCampaignDatabaseCheck,
    createPool,
    sendDatabaseNotReady
} = require("../api/_db");

class FakePool {
    constructor(config) {
        this.config = config;
    }
}

test("refuses connection strings that point at a Majlis database, host or user", () => {
    for (const url of [
        "postgresql://user:secret@db.example.com/majlis_scratchcard",
        "postgresql://user:secret@majlis-db.example.com/campaign",
        "postgresql://majlis_owner:secret@db.example.com/campaign"
    ]) {
        assert.throws(() => createPool(FakePool, url, {}), error => {
            assert.match(error.message, /Arabian Majlis database/);
            assert.doesNotMatch(error.message, /secret/);
            return true;
        });
    }
});

test("refuses local settings that name the Majlis database", () => {
    assert.throws(() => assertNotMajlisTarget(null, { DB_NAME: "majlis_scratchcard" }), /Arabian Majlis/);
});

test("accepts a separate Diya database and defaults local settings to diya_scratchcard", () => {
    const remote = createPool(FakePool, "postgresql://diya:pw@ep-1.neon.tech/diya_scratchcard?sslmode=require", {});
    assert.equal(remote.config.connectionString.includes("diya_scratchcard"), true);
    assert.deepEqual(remote.config.ssl, { rejectUnauthorized: true });
    assert.equal(remote.config.enableChannelBinding, true);

    const local = createPool(FakePool, null, {});
    assert.equal(local.config.database, "diya_scratchcard");
});

test("claims are only allowed once the Diya campaign marker is present", async () => {
    let markerPresent = false;
    let queries = 0;
    const pool = {
        async query(sql, values) {
            queries++;
            assert.match(sql, /FROM public\.campaign_identity/);
            assert.deepEqual(values, [DIYA_CAMPAIGN_ID]);
            return { rows: markerPresent ? [{ campaign: DIYA_CAMPAIGN_ID }] : [] };
        }
    };
    const check = createCampaignDatabaseCheck(pool);

    assert.equal(await check(), false);
    markerPresent = true;
    assert.equal(await check(), true);
    assert.equal(await check(), true);
    assert.equal(queries, 2, "a positive result is cached");
});

test("a missing marker table counts as not ready, without exposing the error", async () => {
    const check = createCampaignDatabaseCheck({
        async query() {
            throw new Error('relation "public.campaign_identity" does not exist');
        }
    });
    assert.equal(await check(), false);

    const res = {
        statusCode: 200,
        body: null,
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; return this; }
    };
    sendDatabaseNotReady(res);
    assert.equal(res.statusCode, 503);
    assert.equal(res.body.error, "CAMPAIGN_DATABASE_NOT_READY");
    assert.doesNotMatch(JSON.stringify(res.body), /relation|campaign_identity/);
});

test("remote databases always use TLS with certificate and hostname verification", () => {
    const { resolveTlsOptions } = require("../api/_db");
    for (const url of [
        "postgresql://u:p@ep-1-pooler.c-9.us-east-2.aws.neon.tech/neondb?sslmode=verify-full",
        "postgresql://u:p@ep-1-pooler.c-9.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require",
        "postgresql://u:p@db.example.com/diya" // no sslmode: still verified, never rejectUnauthorized:false
    ]) {
        assert.deepEqual(resolveTlsOptions(url), { ssl: { rejectUnauthorized: true }, enableChannelBinding: true });
    }
});

test("connection strings that would skip TLS verification on a remote host are refused", () => {
    const { resolveTlsOptions } = require("../api/_db");
    for (const query of ["sslmode=disable", "sslmode=allow", "sslmode=no-verify", "uselibpqcompat=true&sslmode=require"]) {
        assert.throws(
            () => resolveTlsOptions(`postgresql://u:secretpw@ep-1.neon.tech/neondb?${query}`),
            error => {
                assert.match(error.message, /Refusing to connect/);
                assert.doesNotMatch(error.message, /secretpw/);
                return true;
            }
        );
    }
});

test("local development databases connect without TLS, and unparsable strings are not echoed", () => {
    const { resolveTlsOptions } = require("../api/_db");
    assert.deepEqual(resolveTlsOptions("postgresql://u:p@localhost:5432/diya_scratchcard"), { ssl: false });
    assert.deepEqual(resolveTlsOptions("postgresql://u:p@127.0.0.1/diya_scratchcard"), { ssl: false });
    assert.throws(() => resolveTlsOptions("not a url secretpw"), error => !/secretpw/.test(error.message));
});
