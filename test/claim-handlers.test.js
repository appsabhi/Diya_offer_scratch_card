"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createClaimHandlers, resolveAllocationSecret, signAllocationToken } = require("../api/claim-handlers");
const { createOfferCatalog } = require("../shared/offer-catalog");

const TEST_ALLOCATION_SECRET = "test-allocation-secret";
const TEST_VISITOR_ID = "visitor_test_1234";

// Neutral fixture offers: the real Diya offers are configured separately in
// shared/offer-catalog.js, so these tests do not depend on them.
const catalog = createOfferCatalog([
    { id: "test_offer_a_v1", label: "Test Offer A" },
    { id: "test_offer_b_v1", label: "Test Offer B" },
    { id: "test_shared_label_v2", label: "Shared Test Label" },
    { id: "test_retired_shared_label_v1", label: "Shared Test Label", claimable: false }
]);

function handlers(pool) {
    return createClaimHandlers(pool, { catalog, allocationSecret: TEST_ALLOCATION_SECRET });
}

function makeResponse() {
    return {
        statusCode: 200,
        body: null,
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(body) {
            this.body = body;
            return this;
        }
    };
}

function makePool(options = {}) {
    const claims = [];
    let nextId = 1;
    return {
        claims,
        async query(sql, values) {
            if (/^\s*SELECT\s+COUNT/i.test(sql)) {
                const total = claims.filter(row => !String(row.offer_id || "").startsWith("demo_")).length;
                return { rows: [{ total }] };
            }
            if (/^\s*SELECT/i.test(sql)) {
                let rows = claims;
                if (/normalized_mobile_number\s*=\s*\$1\s+AND\s+offer_id\s*=\s*\$2/i.test(sql)) {
                    rows = claims.filter(row =>
                        row.normalized_mobile_number === values[0] && row.offer_id === values[1]);
                } else if (/normalized_mobile_number\s*=\s*\$1/i.test(sql)) {
                    rows = claims.filter(row => row.normalized_mobile_number === values[0]);
                }
                return { rows: rows.slice() };
            }

            assert.match(sql, /^\s*INSERT INTO public\.claims/i);
            const [, mobileNumber, normalizedMobile, email, branch, offer, offerId, claimDateTime] = values;
            const duplicatePair = claims.find(row =>
                row.normalized_mobile_number === normalizedMobile && row.offer_id === offerId);
            if (duplicatePair) {
                const error = new Error("unique violation");
                error.code = "23505";
                error.constraint = "claims_normalized_mobile_number_offer_id_key";
                throw error;
            }
            if (options.mobileOnlyUnique && claims.some(row => row.mobile_number === mobileNumber)) {
                const error = new Error("unique violation");
                error.code = "23505";
                error.constraint = "claims_mobile_number_key";
                throw error;
            }

            claims.push({
                id: nextId++,
                full_name: values[0],
                mobile_number: mobileNumber,
                normalized_mobile_number: normalizedMobile,
                email,
                branch,
                offer,
                offer_id: offerId,
                claim_date_time: claimDateTime,
                created_at: claimDateTime
            });
            return { rowCount: 1, rows: [] };
        }
    };
}

function postRequest(body) {
    const visitorId = body.visitorId || TEST_VISITOR_ID;
    const offerId = body.offerId || body.offer_id || (body.offer === "Shared Test Label" ? "test_shared_label_v2" : "test_offer_a_v1");
    const allocationToken = body.allocationToken !== undefined
        ? body.allocationToken
        : signAllocationToken(visitorId, offerId, TEST_ALLOCATION_SECRET);
    return { body: { branch: "PERAMBRA", visitorId, allocationToken, ...body }, query: {} };
}

test("creates a claim with canonical mobile and stable offer ID", async () => {
    const pool = makePool();
    const { createClaim } = handlers(pool);
    const response = makeResponse();

    await createClaim(postRequest({
        fullName: "A Customer",
        mobileNumber: "+91 98765-43210",
        offerId: "test_offer_a_v1",
        offer: "Test <br> Offer A"
    }), response);

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.body, { success: true, offerId: "test_offer_a_v1", offer: "Test Offer A" });
    assert.equal(pool.claims.length, 1);
    assert.equal(pool.claims[0].mobile_number, "9876543210");
    assert.equal(pool.claims[0].normalized_mobile_number, "9876543210");
    assert.equal(pool.claims[0].branch, "PERAMBRA");
    assert.equal(pool.claims[0].offer_id, "test_offer_a_v1");
    assert.equal(pool.claims[0].offer, "Test Offer A");
});

test("requires a listed branch and stores normalized branch names", async () => {
    const pool = makePool();
    const { createClaim } = handlers(pool);
    const missingResponse = makeResponse();

    await createClaim({
        body: {
            fullName: "A Customer",
            mobileNumber: "9876543210",
            branch: "",
            offerId: "test_offer_a_v1",
            offer: "Test Offer A"
        },
        query: {}
    }, missingResponse);

    assert.equal(missingResponse.statusCode, 400);
    assert.equal(missingResponse.body.success, false);
    assert.equal(pool.claims.length, 0);

    const invalidResponse = makeResponse();

    await createClaim({
        body: {
            fullName: "A Customer",
            mobileNumber: "9876543210",
            branch: "Unknown",
            offerId: "test_offer_a_v1",
            offer: "Test Offer A"
        },
        query: {}
    }, invalidResponse);

    assert.equal(invalidResponse.statusCode, 400);
    assert.equal(invalidResponse.body.error, "INVALID_BRANCH");

    const validResponse = makeResponse();
    await createClaim(postRequest({
        fullName: "A Customer",
        mobileNumber: "9876543210",
        branch: "mukkam",
        offerId: "test_offer_a_v1",
        offer: "Test Offer A"
    }), validResponse);

    assert.equal(validResponse.statusCode, 200);
    assert.equal(pool.claims[0].branch, "MUKKAM");
});

test("requires explicit offer ID for the ambiguous label but accepts the valid explicit ID", async () => {
    const pool = makePool();
    const { createClaim } = handlers(pool);
    const legacyResponse = makeResponse();

    await createClaim(postRequest({
        fullName: "A Customer",
        mobileNumber: "9876543210",
        offer: "Shared Test Label"
    }), legacyResponse);

    assert.equal(legacyResponse.statusCode, 400);
    assert.equal(legacyResponse.body.error, "OFFER_ID_REQUIRED_FOR_AMBIGUOUS_LABEL");
    assert.match(legacyResponse.body.message, /offerId is required/i);
    assert.equal(pool.claims.length, 0);

    const explicitResponse = makeResponse();
    await createClaim(postRequest({
        fullName: "A Customer",
        mobileNumber: "9876543210",
        offerId: "test_shared_label_v2",
        offer: "Shared Test Label"
    }), explicitResponse);

    assert.equal(explicitResponse.statusCode, 200);
    assert.equal(explicitResponse.body.success, true);
    assert.equal(explicitResponse.body.offerId, "test_shared_label_v2");
    assert.equal(pool.claims[0].offer_id, "test_shared_label_v2");
});

test("rejects invalid mobile numbers, unknown offers and retired offer IDs", async () => {
    const { createClaim } = handlers(makePool());
    const requests = [
        [{ fullName: "A Customer", mobileNumber: "12345", offerId: "test_offer_a_v1" }, "INVALID_MOBILE_NUMBER"],
        [{ fullName: "A Customer", mobileNumber: "9876543210", offerId: "unknown" }, "INVALID_OFFER_ID"],
        [{
            fullName: "A Customer",
            mobileNumber: "9876543210",
            offerId: "test_retired_shared_label_v1",
            offer: "Shared Test Label"
        }, "INVALID_OFFER_ID"],
        [{
            fullName: "A Customer",
            mobileNumber: "9876543210",
            offerId: "test_offer_a_v1",
            offer: "Test Offer B"
        }, "OFFER_LABEL_MISMATCH"],
        [{
            fullName: "A Customer",
            mobileNumber: "9876543210",
            offer: "Unrecognized offer"
        }, "INVALID_OFFER"]
    ];

    for (const [body, error] of requests) {
        const response = makeResponse();
        await createClaim(postRequest(body), response);
        assert.equal(response.statusCode, 400);
        assert.equal(response.body.error, error);
    }
});

test("enforces strictly one claim per mobile number regardless of offer or visitorId", async () => {
    const pool = makePool();
    const { createClaim, getClaims } = handlers(pool);

    const first = makeResponse();
    await createClaim(postRequest({
        fullName: "A Customer",
        mobileNumber: "9876543210",
        visitorId: "visitor_one",
        offerId: "test_offer_a_v1",
        offer: "Test Offer A"
    }), first);
    assert.equal(first.body.success, true);

    // Different offerId and different visitorId with the SAME mobile number must be rejected
    const second = makeResponse();
    await createClaim(postRequest({
        fullName: "Another Browser",
        mobileNumber: "+91 98765 43210",
        visitorId: "visitor_two",
        offerId: "test_offer_b_v1",
        offer: "Test Offer B"
    }), second);
    assert.equal(second.statusCode, 200);
    assert.equal(second.body.success, false);
    assert.equal(second.body.error, "ALREADY_CLAIMED");
    assert.equal(second.body.claim.offerId, "test_offer_a_v1");
    assert.equal(pool.claims.length, 1);

    const response = makeResponse();
    await getClaims({ query: { mobileNumber: "+91 98765 43210" } }, response);
    assert.equal(response.body.claimed, true);
    assert.equal(response.body.claims.length, 1);
    assert.equal(response.body.claim.offerId, "test_offer_a_v1");
});

test("prevents duplicate claims for the same customer and offer, including races", async () => {
    const pool = makePool();
    const { createClaim } = handlers(pool);
    const request = () => postRequest({
        fullName: "A Customer",
        mobileNumber: "9876543210",
        offerId: "test_offer_a_v1",
        offer: "Test Offer A"
    });

    const first = makeResponse();
    await createClaim(request(), first);
    assert.equal(first.body.success, true);

    const duplicate = makeResponse();
    await createClaim(request(), duplicate);
    assert.equal(duplicate.body.error, "ALREADY_CLAIMED");
    assert.equal(duplicate.body.claim.offerId, "test_offer_a_v1");

    const concurrentPool = makePool();
    const concurrentHandlers = handlers(concurrentPool);
    const responses = [makeResponse(), makeResponse()];
    await Promise.all(responses.map(response => concurrentHandlers.createClaim(request(), response)));
    assert.equal(concurrentPool.claims.length, 1);
    assert.equal(responses.filter(response => response.body.success).length, 1);
    assert.equal(responses.filter(response => response.body.error === "ALREADY_CLAIMED").length, 1);
});

test("serializes concurrent claims for the same mobile with different offers using advisory locks", async () => {
    const basePool = makePool();
    let lockChain = Promise.resolve();
    const txPool = {
        claims: basePool.claims,
        async query(sql, values) {
            return basePool.query(sql, values);
        },
        async connect() {
            let releaseLock;
            const prevLock = lockChain;
            lockChain = new Promise(resolve => { releaseLock = resolve; });
            return {
                async query(sql, values) {
                    if (/^(BEGIN|COMMIT|ROLLBACK)$/i.test(sql.trim())) return { rows: [] };
                    if (/pg_advisory_xact_lock/i.test(sql)) {
                        await prevLock;
                        return { rows: [] };
                    }
                    return basePool.query(sql, values);
                },
                release() {
                    releaseLock();
                }
            };
        }
    };

    const { createClaim } = handlers(txPool);
    const r1 = makeResponse();
    const r2 = makeResponse();
    await Promise.all([
        createClaim(postRequest({
            fullName: "A Customer",
            mobileNumber: "9876543210",
            visitorId: "visitor_race_1",
            offerId: "test_offer_a_v1",
            offer: "Test Offer A"
        }), r1),
        createClaim(postRequest({
            fullName: "A Customer",
            mobileNumber: "9876543210",
            visitorId: "visitor_race_2",
            offerId: "test_offer_b_v1",
            offer: "Test Offer B"
        }), r2)
    ]);

    assert.equal(basePool.claims.length, 1);
    assert.equal([r1, r2].filter(r => r.body.success).length, 1);
    assert.equal([r1, r2].filter(r => r.body.error === "ALREADY_CLAIMED").length, 1);
});

test("rejects direct API claims with missing, invalid or tampered allocationToken", async () => {
    const pool = makePool();
    const { createClaim } = handlers(pool);

    const missingTokenRes = makeResponse();
    await createClaim(postRequest({
        fullName: "A Customer",
        mobileNumber: "9876543210",
        offerId: "test_offer_a_v1",
        offer: "Test Offer A",
        allocationToken: ""
    }), missingTokenRes);
    assert.equal(missingTokenRes.statusCode, 400);
    assert.equal(missingTokenRes.body.error, "INVALID_ALLOCATION_TOKEN");

    const tamperedOfferRes = makeResponse();
    await createClaim(postRequest({
        fullName: "A Customer",
        mobileNumber: "9876543210",
        visitorId: "visitor_tamper",
        offerId: "test_offer_b_v1",
        offer: "Test Offer B",
        allocationToken: signAllocationToken("visitor_tamper", "test_offer_a_v1", TEST_ALLOCATION_SECRET)
    }), tamperedOfferRes);
    assert.equal(tamperedOfferRes.statusCode, 400);
    assert.equal(tamperedOfferRes.body.error, "INVALID_ALLOCATION_TOKEN");
    assert.equal(pool.claims.length, 0);
});

test("does not expose customer PII (fullName, mobileNumber, email) in public claim responses", async () => {
    const pool = makePool();
    const { createClaim, getClaims } = handlers(pool);

    await createClaim(postRequest({
        fullName: "Sensitive Name",
        mobileNumber: "9876543210",
        email: "secret@example.com",
        offerId: "test_offer_a_v1",
        offer: "Test Offer A"
    }), makeResponse());

    const lookupRes = makeResponse();
    await getClaims({ query: { mobileNumber: "9876543210" } }, lookupRes);
    assert.equal(lookupRes.statusCode, 200);
    assert.equal(lookupRes.body.claim.offerId, "test_offer_a_v1");
    assert.equal(lookupRes.body.claim.branch, "PERAMBRA");
    assert.equal("fullName" in lookupRes.body.claim, false);
    assert.equal("mobileNumber" in lookupRes.body.claim, false);
    assert.equal("email" in lookupRes.body.claim, false);

    const dupRes = makeResponse();
    await createClaim(postRequest({
        fullName: "Sensitive Name",
        mobileNumber: "9876543210",
        offerId: "test_offer_a_v1",
        offer: "Test Offer A"
    }), dupRes);
    assert.equal(dupRes.body.error, "ALREADY_CLAIMED");
    assert.equal("fullName" in dupRes.body.claim, false);
    assert.equal("mobileNumber" in dupRes.body.claim, false);
    assert.equal("email" in dupRes.body.claim, false);
});

test("looks up one offer by normalized mobile and offer ID", async () => {
    const pool = makePool();
    const claimHandlers = handlers(pool);
    await claimHandlers.createClaim(postRequest({
        fullName: "A Customer",
        mobileNumber: "9876543210",
        offerId: "test_offer_a_v1",
        offer: "Test Offer A"
    }), makeResponse());

    const response = makeResponse();
    await claimHandlers.getClaims({
        query: { mobileNumber: "09876543210", offerId: "test_offer_a_v1" }
    }, response);
    assert.equal(response.body.claimed, true);
    assert.equal(response.body.claim.offerId, "test_offer_a_v1");
    assert.equal(response.body.claims.length, 1);
});

test("the default catalog rejects offers that are not in the Diya offer list", async () => {
    const pool = makePool();
    const { createClaim } = createClaimHandlers(pool);
    const response = makeResponse();
    await createClaim(postRequest({
        fullName: "A Customer",
        mobileNumber: "9876543210",
        offerId: "test_offer_a_v1",
        offer: "Test Offer A"
    }), response);

    assert.equal(response.statusCode, 400);
    assert.equal(response.body.error, "INVALID_OFFER_ID");
    assert.equal(pool.claims.length, 0);
});

test("allocatePrize persists across separate serverless instances via signed allocationToken and rejects invalid visitorId", async () => {
    const validIds = new Set(["appachatti_v1", "frypan_v1", "tawa_v1", "push_chopper_v1"]);
    const instance1 = createClaimHandlers(makePool(), { allocationSecret: TEST_ALLOCATION_SECRET });
    const instance2 = createClaimHandlers(makePool(), { allocationSecret: TEST_ALLOCATION_SECRET });

    const invalidRes = makeResponse();
    await instance1.allocatePrize({ body: {}, query: {} }, invalidRes);
    assert.equal(invalidRes.statusCode, 400);
    assert.equal(invalidRes.body.error, "INVALID_VISITOR_ID");

    const firstRes = makeResponse();
    await instance1.allocatePrize({ body: { visitorId: "visitor_123" }, query: {} }, firstRes);
    assert.equal(firstRes.statusCode, 200);
    assert.equal(firstRes.body.success, true);
    assert.ok(validIds.has(firstRes.body.offer.id));
    assert.ok(firstRes.body.allocationToken);
    assert.match(firstRes.body.offer.label, /^Congratulations! You've Won /);

    // Separate serverless instance with empty in-memory Map restores the exact same prize via allocationToken
    for (let i = 0; i < 5; i++) {
        const repeatRes = makeResponse();
        await instance2.allocatePrize({
            body: { visitorId: "visitor_123", allocationToken: firstRes.body.allocationToken },
            query: {}
        }, repeatRes);
        assert.equal(repeatRes.statusCode, 200);
        assert.deepEqual(repeatRes.body.offer, firstRes.body.offer);
        assert.equal(repeatRes.body.allocationToken, firstRes.body.allocationToken);
    }
});

test("claims 299, 301, 599, 601, 899, 901 receive standard prizes and claims 300, 600, 900 receive Gold Coin", async () => {
    const standardIds = new Set(["appachatti_v1", "frypan_v1", "tawa_v1", "push_chopper_v1"]);

    for (const total of [0, 298, 300, 598, 600, 898, 900]) {
        const pool = { async query() { return { rows: [{ total }] }; } };
        const { allocatePrize } = createClaimHandlers(pool, { allocationSecret: TEST_ALLOCATION_SECRET });
        const res = makeResponse();
        await allocatePrize({ body: { visitorId: `visitor_${total}` }, query: {} }, res);
        assert.equal(res.statusCode, 200);
        assert.ok(standardIds.has(res.body.offer.id), `Expected standard prize at committed count ${total}`);
    }

    for (const total of [299, 599, 899]) {
        const milestonePool = { async query() { return { rows: [{ total }] }; } };
        const { allocatePrize } = createClaimHandlers(milestonePool, { allocationSecret: TEST_ALLOCATION_SECRET });
        const res = makeResponse();
        await allocatePrize({ body: { visitorId: `visitor_milestone_${total}` }, query: {} }, res);
        assert.equal(res.statusCode, 200);
        assert.equal(res.body.offer.id, "gold_coin_v1", `Expected Gold Coin at committed count ${total}`);
        assert.equal(res.body.offer.label, "Congratulations! You've Won a Gold Coin");
    }
});

test("simultaneous claims at milestones 300 and 600 award Gold Coin to exactly one claim per milestone", async () => {
    function makeSerializedPool(initialCount) {
        const basePool = makePool();
        for (let i = 0; i < initialCount; i++) {
            basePool.claims.push({
                id: i + 1,
                full_name: `User ${i + 1}`,
                mobile_number: `900000${String(i).padStart(4, "0")}`,
                normalized_mobile_number: `900000${String(i).padStart(4, "0")}`,
                email: "Not Provided",
                branch: "PERAMBRA",
                offer: "Congratulations! You've Won a Tawa",
                offer_id: "tawa_v1",
                claim_date_time: new Date(),
                created_at: new Date()
            });
        }
        let lockChain = Promise.resolve();
        return {
            claims: basePool.claims,
            async query(sql, values) {
                return basePool.query(sql, values);
            },
            async connect() {
                let releaseLock;
                const prevLock = lockChain;
                lockChain = new Promise(resolve => { releaseLock = resolve; });
                return {
                    async query(sql, values) {
                        if (/^(BEGIN|COMMIT|ROLLBACK)$/i.test(sql.trim())) return { rows: [] };
                        if (/pg_advisory_xact_lock/i.test(sql)) {
                            await prevLock;
                            return { rows: [] };
                        }
                        return basePool.query(sql, values);
                    },
                    release() {
                        releaseLock();
                    }
                };
            }
        };
    }

    // Test concurrency across milestone 300 (starting from 298 -> claims 299, 300, 301)
    // and milestone 600 (starting from 598 -> claims 599, 600, 601)
    for (const startCount of [298, 598]) {
        const txPool = makeSerializedPool(startCount);
        const handler = createClaimHandlers(txPool, { allocationSecret: TEST_ALLOCATION_SECRET });

        const allocs = await Promise.all([0, 1, 2].map(async idx => {
            const res = makeResponse();
            await handler.allocatePrize({ body: { visitorId: `visitor_${startCount}_${idx}` }, query: {} }, res);
            return res;
        }));

        const claimResponses = await Promise.all(allocs.map(async (alloc, idx) => {
            const res = makeResponse();
            await handler.createClaim({
                body: {
                    fullName: `Customer ${startCount + idx + 1}`,
                    mobileNumber: `98888${String(startCount + idx).padStart(5, "0")}`,
                    branch: "PERAMBRA",
                    visitorId: `visitor_${startCount}_${idx}`,
                    offerId: alloc.body.offer.id,
                    offer: alloc.body.offer.label,
                    allocationToken: alloc.body.allocationToken
                },
                query: {}
            }, res);
            return res;
        }));

        assert.ok(claimResponses.every(r => r.body.success === true));
        assert.equal(txPool.claims.length, startCount + 3);
        const newClaims = txPool.claims.slice(startCount);
        const goldCoins = newClaims.filter(c => c.offer_id === "gold_coin_v1");
        assert.equal(goldCoins.length, 1, `Expected exactly 1 Gold Coin at milestone ${startCount + 2}`);
        assert.equal(txPool.claims[startCount + 1].offer_id, "gold_coin_v1");
        assert.notEqual(txPool.claims[startCount].offer_id, "gold_coin_v1");
        assert.notEqual(txPool.claims[startCount + 2].offer_id, "gold_coin_v1");
    }
});

test("failed and duplicate claims do not affect the successful-claim count or consume milestones", async () => {
    const pool = makePool();
    for (let i = 0; i < 298; i++) {
        pool.claims.push({
            id: i + 1,
            full_name: `User ${i + 1}`,
            mobile_number: `900000${String(i).padStart(4, "0")}`,
            normalized_mobile_number: `900000${String(i).padStart(4, "0")}`,
            email: "Not Provided",
            branch: "PERAMBRA",
            offer: "Congratulations! You've Won an Appachatti",
            offer_id: "appachatti_v1",
            claim_date_time: new Date(),
            created_at: new Date()
        });
    }

    const handler = createClaimHandlers(pool, { allocationSecret: TEST_ALLOCATION_SECRET });

    // Abandoned allocation (never submitted) does not increase count
    const abandonedAlloc = makeResponse();
    await handler.allocatePrize({ body: { visitorId: "abandoned_visitor" }, query: {} }, abandonedAlloc);
    assert.equal(pool.claims.length, 298);

    // Failed claim (invalid mobile) does not increase count
    const failedRes = makeResponse();
    await handler.createClaim({
        body: {
            fullName: "Invalid User",
            mobileNumber: "12345",
            branch: "PERAMBRA",
            visitorId: "abandoned_visitor",
            offerId: abandonedAlloc.body.offer.id,
            offer: abandonedAlloc.body.offer.label,
            allocationToken: abandonedAlloc.body.allocationToken
        },
        query: {}
    }, failedRes);
    assert.equal(failedRes.statusCode, 400);
    assert.equal(pool.claims.length, 298);

    // Duplicate mobile claim does not increase count
    const dupAlloc = makeResponse();
    await handler.allocatePrize({ body: { visitorId: "dup_visitor" }, query: {} }, dupAlloc);
    const dupRes = makeResponse();
    await handler.createClaim({
        body: {
            fullName: "Dup User",
            mobileNumber: "9000000000",
            branch: "PERAMBRA",
            visitorId: "dup_visitor",
            offerId: dupAlloc.body.offer.id,
            offer: dupAlloc.body.offer.label,
            allocationToken: dupAlloc.body.allocationToken
        },
        query: {}
    }, dupRes);
    assert.equal(dupRes.body.error, "ALREADY_CLAIMED");
    assert.equal(pool.claims.length, 298);

    // Claim 299 -> standard offer
    const alloc299 = makeResponse();
    await handler.allocatePrize({ body: { visitorId: "visitor_299" }, query: {} }, alloc299);
    const res299 = makeResponse();
    await handler.createClaim({
        body: {
            fullName: "User 299",
            mobileNumber: "9888800299",
            branch: "PERAMBRA",
            visitorId: "visitor_299",
            offerId: alloc299.body.offer.id,
            offer: alloc299.body.offer.label,
            allocationToken: alloc299.body.allocationToken
        },
        query: {}
    }, res299);
    assert.equal(res299.statusCode, 200);
    assert.notEqual(res299.body.offerId, "gold_coin_v1");
    assert.equal(pool.claims.length, 299);

    // Claim 300 -> Gold Coin (even if customer scratched before milestone 300 was reached)
    const res300 = makeResponse();
    await handler.createClaim({
        body: {
            fullName: "User 300",
            mobileNumber: "9888800300",
            branch: "PERAMBRA",
            visitorId: "abandoned_visitor",
            offerId: abandonedAlloc.body.offer.id,
            offer: abandonedAlloc.body.offer.label,
            allocationToken: abandonedAlloc.body.allocationToken
        },
        query: {}
    }, res300);
    assert.equal(res300.statusCode, 200);
    assert.equal(res300.body.offerId, "gold_coin_v1");
    assert.equal(pool.claims.length, 300);
});

test("resolveAllocationSecret requires ALLOCATION_SECRET in production without falling back to DATABASE_URL", () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevSecret = process.env.ALLOCATION_SECRET;
    const prevDbUrl = process.env.DATABASE_URL;

    try {
        process.env.NODE_ENV = "production";
        delete process.env.ALLOCATION_SECRET;
        process.env.DATABASE_URL = "postgresql://user:pass@localhost/db";
        assert.throws(() => resolveAllocationSecret(), /ALLOCATION_SECRET/i);

        process.env.ALLOCATION_SECRET = "explicit-prod-secret-value";
        assert.equal(resolveAllocationSecret(), "explicit-prod-secret-value");
    } finally {
        if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = prevNodeEnv;
        if (prevSecret === undefined) delete process.env.ALLOCATION_SECRET;
        else process.env.ALLOCATION_SECRET = prevSecret;
        if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
        else process.env.DATABASE_URL = prevDbUrl;
    }
});

test("allocatePrize persists in public.visitor_allocations across instances and uses HttpOnly cookie fallback", async () => {
    const allocations = new Map();
    const sharedPool = {
        async query(sql, values) {
            if (/SELECT\s+COUNT/i.test(sql)) return { rows: [{ total: 0 }] };
            if (/FROM\s+public\.visitor_allocations/i.test(sql)) {
                const offerId = allocations.get(values[0]);
                return { rows: offerId ? [{ offer_id: offerId }] : [] };
            }
            if (/INSERT\s+INTO\s+public\.visitor_allocations/i.test(sql)) {
                if (!allocations.has(values[0])) allocations.set(values[0], values[1]);
                return { rowCount: 1, rows: [] };
            }
            return { rows: [] };
        }
    };

    const instance1 = createClaimHandlers(sharedPool, { allocationSecret: TEST_ALLOCATION_SECRET });
    const instance2 = createClaimHandlers(sharedPool, { allocationSecret: TEST_ALLOCATION_SECRET });

    const headers1 = {};
    const res1 = {
        ...makeResponse(),
        setHeader(k, v) { headers1[k] = v; }
    };
    await instance1.allocatePrize({ body: { visitorId: "visitor_persist_1" }, query: {}, headers: {} }, res1);
    assert.equal(res1.statusCode, 200);
    assert.match(headers1["Set-Cookie"], /diya_vid=visitor_persist_1/);
    assert.match(headers1["Set-Cookie"], /HttpOnly/);

    // Second instance with NO allocationToken and NO body visitorId (cookie fallback only)
    const res2 = makeResponse();
    await instance2.allocatePrize({
        body: {},
        query: {},
        headers: { cookie: "diya_vid=visitor_persist_1" }
    }, res2);
    assert.equal(res2.statusCode, 200);
    assert.deepEqual(res2.body.offer, res1.body.offer);
});

test("createClaim accepts claims on Jan 31, 2027 IST and rejects from Feb 1, 2027 IST", async () => {
    const pool = makePool();
    const beforeExpiry = createClaimHandlers(pool, {
        catalog,
        allocationSecret: TEST_ALLOCATION_SECRET,
        now: () => Date.parse("2027-01-31T23:59:59+05:30")
    });
    const resValid = makeResponse();
    await beforeExpiry.createClaim(postRequest({
        fullName: "Asha",
        mobileNumber: "9876543210",
        offerId: "test_offer_a_v1"
    }), resValid);
    assert.equal(resValid.statusCode, 200);
    assert.equal(resValid.body.success, true);

    const afterExpiry = createClaimHandlers(pool, {
        catalog,
        allocationSecret: TEST_ALLOCATION_SECRET,
        now: () => Date.parse("2027-02-01T00:00:00+05:30")
    });
    const resExpired = makeResponse();
    await afterExpiry.createClaim(postRequest({
        fullName: "Bala",
        mobileNumber: "9123456789",
        offerId: "test_offer_a_v1"
    }), resExpired);
    assert.equal(resExpired.statusCode, 410);
    assert.equal(resExpired.body.success, false);
    assert.equal(resExpired.body.error, "CAMPAIGN_EXPIRED");
});
