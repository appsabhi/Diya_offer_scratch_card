"use strict";

/*
 * Browser + Node helpers for the Diya Gold & Diamonds claim state stored in
 * localStorage. Exposed in the browser as window.DiyaClaimState.
 */
(function (root, factory) {
    const claimState = factory();
    if (typeof module === "object" && module.exports) {
        module.exports = claimState;
    } else {
        root.DiyaClaimState = claimState;
    }
}(typeof globalThis !== "undefined" ? globalThis : this, function () {
    const STORAGE_PREFIX = "diya_";

    function normalizeMobileNumber(value) {
        if (value === null || value === undefined) return null;

        const formatted = String(value).trim();
        if (!/^[\d\s()+.-]+$/.test(formatted)) return null;

        let digits = formatted.replace(/\D/g, "");
        if (digits.length === 14 && digits.startsWith("0091")) {
            digits = digits.slice(4);
        } else if (digits.length === 13 && digits.startsWith("091")) {
            digits = digits.slice(3);
        } else if (digits.length === 12 && digits.startsWith("91")) {
            digits = digits.slice(2);
        } else if (digits.length === 11 && digits.startsWith("0")) {
            digits = digits.slice(1);
        }

        return /^[6-9]\d{9}$/.test(digits) ? digits : null;
    }

    function offerClaimedKey(mobileNumber, offerId) {
        const normalizedMobile = normalizeMobileNumber(mobileNumber);
        return normalizedMobile && offerId
            ? `${STORAGE_PREFIX}claimed_${normalizedMobile}_${encodeURIComponent(offerId)}`
            : null;
    }

    function offerClaimedAtKey(mobileNumber, offerId) {
        const normalizedMobile = normalizeMobileNumber(mobileNumber);
        return normalizedMobile && offerId
            ? `${STORAGE_PREFIX}claimed_at_${normalizedMobile}_${encodeURIComponent(offerId)}`
            : null;
    }

    // Campaign is valid through January 31, 2027 (inclusive) in Asia/Kolkata (UTC+05:30).
    // Expires starting February 1, 2027 at 00:00:00 Asia/Kolkata.
    const CAMPAIGN_FINAL_DATE_IST = "2027-01-31";
    const CAMPAIGN_EXPIRY_MS = Date.parse("2027-02-01T00:00:00+05:30");

    function isCampaignExpired(nowMs = Date.now()) {
        return Number(nowMs) >= CAMPAIGN_EXPIRY_MS;
    }

    function claimsFromResponse(data) {
        if (data && Array.isArray(data.claims)) return data.claims;
        if (data && data.claim) return [data.claim];
        return [];
    }

    return {
        STORAGE_PREFIX,
        CAMPAIGN_FINAL_DATE_IST,
        CAMPAIGN_EXPIRY_MS,
        isCampaignExpired,
        offerClaimedKey,
        offerClaimedAtKey,
        normalizeMobileNumber,
        claimsFromResponse
    };
}));
