"use strict";

/*
 * ==========================================================================
 * LOCAL MILESTONE TEST SERVER (ISOLATED IN-MEMORY TEST DATABASE)
 * ==========================================================================
 * Starts the Diya scratch-card website on http://localhost:5000 backed by
 * a completely isolated in-memory test database.
 *
 * - NEVER loads .env or connects to Neon / production PostgreSQL.
 * - Uses the real createClaimHandlers() from api/claim-handlers.js.
 * - Lets you set the committed claim count (e.g. 298 -> next claim is 299)
 *   to manually test claims 299, 300, 301, 599, 600, 601, 899, 900, 901.
 */

if (process.env.NODE_ENV === "production") {
    console.error("[Local Test Server] Refusing to run in production mode.");
    process.exit(1);
}

const express = require("express");
const path = require("path");
const { createClaimHandlers } = require("../api/claim-handlers");

const PORT = Number(process.env.LOCAL_TEST_PORT || 5000);
const LOCAL_TEST_SECRET = "diya-local-milestone-test-secret";

function parseInitialCount(argv) {
    const arg = argv.find(item => item.startsWith("--count="));
    if (!arg) return 0;
    const n = Number(arg.split("=")[1]);
    return Number.isInteger(n) && n >= 0 ? n : 0;
}

function createIsolatedTestPool(initialCount = 0) {
    const claims = [];
    const visitorAllocations = new Map();
    let nextId = 1;
    let lockChain = Promise.resolve();

    function seedClaims(targetCount) {
        const count = Number.isInteger(Number(targetCount)) ? Math.max(0, Math.floor(Number(targetCount))) : 0;
        claims.length = 0;
        visitorAllocations.clear();
        nextId = 1;

        for (let i = 0; i < count; i++) {
            const claimNum = i + 1;
            const mobile = `80000${String(claimNum).padStart(5, "0")}`;
            const isMilestone = claimNum % 300 === 0;
            claims.push({
                id: nextId++,
                full_name: `Seeded Test Claim ${claimNum}`,
                mobile_number: mobile,
                normalized_mobile_number: mobile,
                email: "Not Provided",
                branch: "PERAMBRA",
                offer: isMilestone
                    ? "Congratulations! You've Won a Gold Coin"
                    : "Congratulations! You've Won a Tawa",
                offer_id: isMilestone ? "gold_coin_v1" : "tawa_v1",
                claim_date_time: new Date(),
                created_at: new Date()
            });
        }
    }

    seedClaims(initialCount);

    async function runQuery(sql, values = []) {
        if (/^\s*SELECT\s+COUNT/i.test(sql)) {
            return { rows: [{ total: claims.length }] };
        }

        if (/FROM\s+public\.visitor_allocations/i.test(sql)) {
            const offerId = visitorAllocations.get(values[0]);
            return { rows: offerId ? [{ offer_id: offerId }] : [] };
        }

        if (/INSERT\s+INTO\s+public\.visitor_allocations/i.test(sql)) {
            if (!visitorAllocations.has(values[0])) {
                visitorAllocations.set(values[0], values[1]);
            }
            return { rowCount: 1, rows: [] };
        }

        if (/^\s*SELECT\s+/i.test(sql) && /FROM\s+public\.claims/i.test(sql)) {
            let rows = claims;
            if (/normalized_mobile_number\s*=\s*\$1\s+AND\s+offer_id\s*=\s*\$2/i.test(sql)) {
                rows = claims.filter(row =>
                    row.normalized_mobile_number === values[0] && row.offer_id === values[1]);
            } else if (/normalized_mobile_number\s*=\s*\$1/i.test(sql)) {
                rows = claims.filter(row => row.normalized_mobile_number === values[0]);
            }
            return { rows: rows.slice() };
        }

        if (/^\s*INSERT\s+INTO\s+public\.claims/i.test(sql)) {
            const [fullName, mobileNumber, normalizedMobile, email, branch, offer, offerId, claimDateTime] = values;
            const duplicate = claims.find(row => row.normalized_mobile_number === normalizedMobile);
            if (duplicate) {
                const error = new Error("duplicate mobile");
                error.code = "23505";
                error.constraint = "claims_normalized_mobile_number_key";
                throw error;
            }
            const row = {
                id: nextId++,
                full_name: fullName,
                mobile_number: mobileNumber,
                normalized_mobile_number: normalizedMobile,
                email,
                branch,
                offer,
                offer_id: offerId,
                claim_date_time: claimDateTime,
                created_at: new Date()
            };
            claims.push(row);
            return { rowCount: 1, rows: [] };
        }

        return { rows: [] };
    }

    return {
        claims,
        seedClaims,
        query: runQuery,
        async connect() {
            let releaseLock;
            const prevLock = lockChain;
            lockChain = new Promise(resolve => { releaseLock = resolve; });
            return {
                async query(sql, values) {
                    if (/^(BEGIN|COMMIT|ROLLBACK)$/i.test(sql.trim())) {
                        return { rows: [] };
                    }
                    if (/pg_advisory_xact_lock/i.test(sql)) {
                        await prevLock;
                        return { rows: [] };
                    }
                    return runQuery(sql, values);
                },
                release() {
                    releaseLock();
                }
            };
        }
    };
}

const initialCount = parseInitialCount(process.argv.slice(2));
const localPool = createIsolatedTestPool(initialCount);
const handlers = createClaimHandlers(localPool, { allocationSecret: LOCAL_TEST_SECRET });

const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, "..")));

app.get("/api/health", (req, res) => {
    res.json({
        ok: true,
        mode: "isolated-local-test-db",
        committedClaims: localPool.claims.length,
        nextClaimNumber: localPool.claims.length + 1
    });
});

app.post("/api/allocate", handlers.allocatePrize);
app.get("/api/claims", handlers.getClaims);
app.post("/api/claims", handlers.createClaim);

app.get("/__local_test/status", (req, res) => {
    const lastClaim = localPool.claims[localPool.claims.length - 1] || null;
    res.json({
        committedClaims: localPool.claims.length,
        nextClaimNumber: localPool.claims.length + 1,
        lastClaim: lastClaim
            ? {
                claimNumber: localPool.claims.length,
                offerId: lastClaim.offer_id,
                offer: lastClaim.offer,
                mobileNumber: lastClaim.normalized_mobile_number
            }
            : null
    });
});

app.post("/__local_test/set-count", (req, res) => {
    const count = Number(req.body && req.body.count);
    if (!Number.isInteger(count) || count < 0 || count > 10000) {
        return res.status(400).json({ error: "count must be an integer between 0 and 10000" });
    }
    localPool.seedClaims(count);
    console.log(`[Local Test DB] Seeded ${count} committed claims. Next claim will be #${count + 1}.`);
    return res.json({
        committedClaims: localPool.claims.length,
        nextClaimNumber: localPool.claims.length + 1
    });
});

app.listen(PORT, () => {
    console.log("=================================================================");
    console.log(" DIYA SCRATCH CARD - ISOLATED LOCAL MILESTONE TEST SERVER");
    console.log("=================================================================");
    console.log(` URL               : http://localhost:${PORT}`);
    console.log(" Database          : Isolated in-memory test DB (Neon untouched)");
    console.log(` Committed Claims  : ${localPool.claims.length} (next claim will be #${localPool.claims.length + 1})`);
    console.log("=================================================================");
});
