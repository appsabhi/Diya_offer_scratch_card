"use strict";

/*
 * The Diya offers are configured in two places:
 *   - REWARD_POOL in script.js               (scratch card page)
 *   - DIYA_OFFERS in shared/offer-catalog.js (server-side allow-list)
 * This test fails if they drift apart, so a claim can never be rejected
 * because one list was updated and the other was not.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { offers, normalizeOfferLabel } = require("../shared/offer-catalog");

const root = path.join(__dirname, "..");

function readRewardPool(file) {
    const source = fs.readFileSync(path.join(root, file), "utf8");
    const match = source.match(/const REWARD_POOL = (\[[\s\S]*?\n\s*\]);/);
    assert.ok(match, `REWARD_POOL array not found in ${file}`);
    // JSON round-trip converts the sandbox's arrays/objects into this realm's types.
    return JSON.parse(JSON.stringify(vm.runInNewContext(match[1])));
}

const pools = {
    "script.js": readRewardPool("script.js")
};

const claimableCatalog = offers
    .filter(offer => offer.claimable)
    .map(offer => ({ id: offer.id, label: normalizeOfferLabel(offer.label) }))
    .sort((a, b) => a.id.localeCompare(b.id));

for (const [file, pool] of Object.entries(pools)) {
    test(`${file} REWARD_POOL matches the server-side offer catalog`, () => {
        const normalized = pool
            .map(offer => ({ id: offer.id, label: normalizeOfferLabel(offer.label) }))
            .sort((a, b) => a.id.localeCompare(b.id));
        assert.deepEqual(normalized, claimableCatalog);
    });

    test(`${file} REWARD_POOL entries are well formed`, () => {
        const ids = new Set();
        for (const offer of pool) {
            assert.equal(typeof offer.id, "string");
            assert.ok(offer.id.trim().length > 0);
            assert.ok(!ids.has(offer.id), `duplicate offer id ${offer.id}`);
            ids.add(offer.id);
            assert.equal(typeof offer.label, "string");
            assert.ok(normalizeOfferLabel(offer.label).length > 0);
            assert.equal(typeof offer.isWinner, "boolean");
            if (offer.terms !== undefined) assert.equal(typeof offer.terms, "string");
        }
    });
}

test("no Majlis offers remain in any offer list", () => {
    const majlisIds = ["delivery_5_percent_orders_v1", "offer50Rs", "offer20", "offer174", "offerChampagne"];
    for (const pool of [...Object.values(pools), offers]) {
        for (const offer of pool) {
            assert.ok(!majlisIds.includes(offer.id), `Majlis offer ${offer.id} still configured`);
        }
    }
});

test("no demo offers remain in any offer list or page markup", () => {
    for (const pool of [...Object.values(pools), offers]) {
        for (const offer of pool) {
            assert.ok(!offer.id.startsWith("demo_") && offer.demo !== true, `Demo offer ${offer.id} still configured`);
        }
    }
    for (const page of ["index.html"]) {
        const html = fs.readFileSync(path.join(root, page), "utf8");
        assert.doesNotMatch(html, /demo-offer-flag|DEMO OFFER/);
    }
});
