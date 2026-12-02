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

test("only the three temporary demo offers are active until approved offers are supplied", () => {
    assert.deepEqual(defaultCatalog.offers.map(offer => offer.id), [
        "demo_gold_shopping_5pct_v1",
        "demo_diamond_celebration_10pct_v1",
        "demo_diya_exclusive_15pct_v1"
    ]);
    assert.ok(defaultCatalog.offers.every(offer => offer.claimable && offer.id.startsWith("demo_")));
    assert.equal(
        defaultCatalog.resolveClaimableOffer("demo_diamond_celebration_10pct_v1", "Diamond Celebration <br> 10% OFF").error,
        null
    );
    assert.equal(defaultCatalog.resolveClaimableOffer("anything", "Anything").error, "INVALID_OFFER_ID");
    assert.equal(defaultCatalog.resolveClaimableOffer(undefined, "Anything").error, "INVALID_OFFER");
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
