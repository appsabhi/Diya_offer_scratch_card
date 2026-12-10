"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
    STORAGE_PREFIX,
    CAMPAIGN_EXPIRY_MS,
    isCampaignExpired,
    claimsFromResponse,
    offerClaimedAtKey,
    offerClaimedKey,
    normalizeMobileNumber: normalizeClaimStateMobile
} = require("../shared/claim-state");
const { normalizeIndianMobileNumber } = require("../shared/mobile-number");

test("claim state keys use the Diya storage prefix", () => {
    assert.equal(STORAGE_PREFIX, "diya_");
    assert.equal(offerClaimedKey("9876543210", "offer_a"), "diya_claimed_9876543210_offer_a");
    assert.equal(offerClaimedAtKey("9876543210", "offer_a"), "diya_claimed_at_9876543210_offer_a");
    assert.doesNotMatch(offerClaimedKey("9876543210", "offer_a"), /majlis/i);
});

test("claim state keys are scoped to normalized customer mobile and immutable offer ID", () => {
    assert.notEqual(
        offerClaimedKey("9876543210", "offer_a"),
        offerClaimedKey("9876543210", "offer_b")
    );
    assert.notEqual(
        offerClaimedKey("9876543210", "offer_a"),
        offerClaimedKey("9123456789", "offer_a")
    );
    assert.notEqual(
        offerClaimedAtKey("9876543210", "offer_a"),
        offerClaimedAtKey("9876543210", "offer_b")
    );
    assert.equal(
        offerClaimedKey("+91 98765-43210", "offer_a"),
        offerClaimedKey("09876543210", "offer_a")
    );
    assert.equal(offerClaimedKey("12345", "offer_a"), null);
    assert.equal(offerClaimedKey("9876543210", ""), null);
});

test("frontend claim-state and backend mobile normalization stay aligned", () => {
    for (const mobile of ["9876543210", "+91 98765 43210", "09876543210", "0091-9876543210", "5876543210", "abc"]) {
        assert.equal(normalizeClaimStateMobile(mobile), normalizeIndianMobileNumber(mobile));
    }
});

test("reads both multi-claim and single-claim API responses", () => {
    const claims = [{ offerId: "offer_a" }, { offerId: "offer_b" }];
    assert.deepEqual(claimsFromResponse({ claims }), claims);
    assert.deepEqual(claimsFromResponse({ claim: claims[0] }), [claims[0]]);
    assert.deepEqual(claimsFromResponse({}), []);
});

test("campaign validity ends after January 31, 2027 (Asia/Kolkata)", () => {
    assert.equal(CAMPAIGN_EXPIRY_MS, Date.parse("2027-02-01T00:00:00+05:30"));
    assert.equal(isCampaignExpired(Date.parse("2027-01-31T23:59:59.999+05:30")), false);
    assert.equal(isCampaignExpired(Date.parse("2027-02-01T00:00:00.000+05:30")), true);
});
