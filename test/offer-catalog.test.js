"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const defaultCatalog = require("../shared/offer-catalog");
const { createOfferCatalog, normalizeOfferLabel } = defaultCatalog;

// Neutral fixture offers; the real Diya offers live in shared/offer-catalog.js.
const catalog = createOfferCatalog([
    { id: "test_offer_a_v1", label: "Rs.500 Test Offer" },
    { id: "test_shared_label_v2", label: "Shared Test Label" },
    { id: "test_retired_shared_label_v1", label: "Shared Test Label", claimable: false }
]);

test("the four campaign prizes and post-300 Gold Coin prize are configured", () => {
    assert.deepEqual(defaultCatalog.offers.map(offer => offer.id), [
        "appachatti_v1",
        "frypan_v1",
        "tawa_v1",
        "push_chopper_v1",
        "gold_coin_v1"
    ]);
    assert.ok(defaultCatalog.offers.every(offer => offer.claimable && !offer.id.startsWith("demo_")));
    assert.equal(
        defaultCatalog.resolveClaimableOffer("appachatti_v1", "Congratulations! You've Won an Appachatti").error,
        null
    );
    assert.equal(
        defaultCatalog.resolveClaimableOffer("gold_coin_v1", "Congratulations! You've Won a Gold Coin").error,
        null
    );
    assert.equal(defaultCatalog.resolveClaimableOffer("demo_gold_shopping_5pct_v1", "Gold Shopping Special 5% OFF").error, "INVALID_OFFER_ID");
    assert.equal(defaultCatalog.resolveClaimableOffer("anything", "Anything").error, "INVALID_OFFER_ID");
    assert.equal(defaultCatalog.resolveClaimableOffer(undefined, "Anything").error, "INVALID_OFFER");
});

test("allocates each of the four prizes with equal 25% probability for participants 1-300 and Gold Coin from 301+", () => {
    const expectedIds = ["appachatti_v1", "frypan_v1", "tawa_v1", "push_chopper_v1"];
    for (let i = 0; i < 4; i++) {
        const allocated = defaultCatalog.allocateOfferForCount(0, length => {
            assert.equal(length, 4);
            return i;
        });
        assert.equal(allocated.id, expectedIds[i]);
    }
    // Participant 299 (count 298) and Participant 300 (count 299)
    assert.ok(expectedIds.includes(defaultCatalog.allocateOfferForCount(298, () => 1).id));
    assert.ok(expectedIds.includes(defaultCatalog.allocateOfferForCount(299, () => 2).id));
    // Participant 301+ (count >= 300)
    assert.equal(defaultCatalog.allocateOfferForCount(300, () => 0).id, "gold_coin_v1");
    assert.equal(defaultCatalog.allocateOfferForCount(500, () => 3).id, "gold_coin_v1");
});

test("provides stable IDs for configured offers", () => {
    assert.equal(catalog.getOfferById("test_offer_a_v1").label, "Rs.500 Test Offer");
    assert.equal(catalog.getOfferById(" test_offer_a_v1 ").id, "test_offer_a_v1");
    assert.equal(catalog.getOfferById("missing"), null);
    assert.equal(catalog.getOfferById(42), null);
});

test("keeps retired offers non-claimable and rejects ambiguous label-only claims", () => {
    const retired = catalog.getOfferById("test_retired_shared_label_v1");
    assert.ok(retired);
    assert.equal(retired.claimable, false);
    assert.equal(catalog.resolveClaimableOffer(retired.id, retired.label).error, "INVALID_OFFER_ID");
    assert.equal(
        catalog.resolveClaimableOffer(undefined, retired.label).error,
        "OFFER_ID_REQUIRED_FOR_AMBIGUOUS_LABEL"
    );
    const explicit = catalog.resolveClaimableOffer("test_shared_label_v2", retired.label);
    assert.equal(explicit.error, null);
    assert.equal(explicit.offer.id, "test_shared_label_v2");
});

test("accepts a label only when it maps unambiguously, after normalisation", () => {
    const result = catalog.resolveClaimableOffer(undefined, "<b>₹500</b> <br> Test Offer");
    assert.equal(result.error, null);
    assert.equal(result.offer.id, "test_offer_a_v1");
    assert.equal(normalizeOfferLabel(" ₹500 <br> Test   Offer "), normalizeOfferLabel("Rs.500 Test Offer"));
});

test("rejects mismatched IDs and labels", () => {
    assert.equal(
        catalog.resolveClaimableOffer("test_offer_a_v1", "Shared Test Label").error,
        "OFFER_LABEL_MISMATCH"
    );
    assert.equal(catalog.resolveClaimableOffer("not-an-offer", "Rs.500 Test Offer").error, "INVALID_OFFER_ID");
    assert.equal(catalog.resolveClaimableOffer(undefined, "").error, "OFFER_ID_REQUIRED");
});
