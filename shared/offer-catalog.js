"use strict";

const crypto = require("crypto");

/*
 * ==========================================================================
 * DIYA GOLD & DIAMONDS: SERVER-SIDE OFFER ALLOW-LIST & PRIZE ALLOCATION
 * ==========================================================================
 *
 * The backend accepts a claim only when its offerId is listed here AND its
 * label matches (after normalisation: HTML tags removed, "₹" read as "Rs.",
 * whitespace collapsed, case ignored).
 *
 * Campaign rule:
 *   - Claims 1-299, 301-599, 601-899, ...: Appachatti, Frypan, Tawa, Push Chopper (equal 25% each).
 *   - Every 300th successful claim (300, 600, 900, ...): Gold Coin.
 */
const STANDARD_PRIZE_LIMIT = 300;

const DIYA_OFFERS = [
    { id: "appachatti_v1",   label: "Congratulations! You've Won an Appachatti",  tier: "standard" },
    { id: "frypan_v1",       label: "Congratulations! You've Won a Frypan",       tier: "standard" },
    { id: "tawa_v1",         label: "Congratulations! You've Won a Tawa",         tier: "standard" },
    { id: "push_chopper_v1", label: "Congratulations! You've Won a Push Chopper", tier: "standard" },
    { id: "gold_coin_v1",    label: "Congratulations! You've Won a Gold Coin",    tier: "post_limit" }
];

function normalizeOfferLabel(value) {
    return String(value || "")
        .replace(/<[^>]*>/g, " ")
        .replace(/₹/g, "Rs.")
        .replace(/\s+/g, " ")
        .trim()
        .toLowerCase();
}

function createOfferCatalog(offerList) {
    const offerById = new Map(offerList.map(offer => [offer.id, Object.freeze({
        ...offer,
        claimable: offer.claimable !== false
    })]));
    const offers = Object.freeze(Array.from(offerById.values()));

    function getOfferById(id) {
        if (typeof id !== "string") return null;
        return offerById.get(id.trim()) || null;
    }

    function resolveClaimableOffer(offerId, label) {
        if (offerId !== undefined && offerId !== null && String(offerId).trim() !== "") {
            const offer = getOfferById(String(offerId));
            if (!offer || !offer.claimable) {
                return { offer: null, error: "INVALID_OFFER_ID" };
            }

            if (label !== undefined && label !== null && String(label).trim() !== ""
                && normalizeOfferLabel(label) !== normalizeOfferLabel(offer.label)) {
                return { offer: null, error: "OFFER_LABEL_MISMATCH" };
            }

            return { offer, error: null };
        }

        const normalizedLabel = normalizeOfferLabel(label);
        if (!normalizedLabel) return { offer: null, error: "OFFER_ID_REQUIRED" };

        const matches = offers.filter(offer => normalizeOfferLabel(offer.label) === normalizedLabel);
        if (matches.length > 1) {
            return { offer: null, error: "OFFER_ID_REQUIRED_FOR_AMBIGUOUS_LABEL" };
        }

        if (matches.length !== 1) {
            return { offer: null, error: "INVALID_OFFER" };
        }

        const resolved = matches[0];
        if (!resolved.claimable) return { offer: null, error: "INVALID_OFFER" };
        return { offer: resolved, error: null };
    }

    const standardOffers = Object.freeze(offers.filter(offer => offer.claimable && offer.tier !== "post_limit"));
    const postLimitOffer = offers.find(offer => offer.claimable && offer.tier === "post_limit") || null;

    function isMilestoneClaimNumber(claimNumber) {
        return Number.isInteger(claimNumber) && claimNumber > 0 && claimNumber % STANDARD_PRIZE_LIMIT === 0;
    }

    function allocateOfferForCount(claimedCount, randomIndexFn = length => crypto.randomInt(0, length)) {
        const count = Number.isFinite(Number(claimedCount)) ? Math.max(0, Math.floor(Number(claimedCount))) : 0;
        const nextClaimNumber = count + 1;
        if (isMilestoneClaimNumber(nextClaimNumber) && postLimitOffer) {
            return postLimitOffer;
        }
        if (standardOffers.length === 0) {
            return postLimitOffer;
        }
        const index = randomIndexFn(standardOffers.length);
        return standardOffers[index];
    }

    function resolveOfferForClaimCount(claimedCount, selectedOffer, randomIndexFn = length => crypto.randomInt(0, length)) {
        const count = Number.isFinite(Number(claimedCount)) ? Math.max(0, Math.floor(Number(claimedCount))) : 0;
        const nextClaimNumber = count + 1;
        if (isMilestoneClaimNumber(nextClaimNumber) && postLimitOffer) {
            return postLimitOffer;
        }
        if (selectedOffer && (!postLimitOffer || selectedOffer.id !== postLimitOffer.id)) {
            return selectedOffer;
        }
        if (standardOffers.length > 0) {
            return standardOffers[randomIndexFn(standardOffers.length)];
        }
        return selectedOffer || postLimitOffer;
    }

    return {
        offers,
        getOfferById,
        normalizeOfferLabel,
        resolveClaimableOffer,
        allocateOfferForCount,
        resolveOfferForClaimCount,
        isMilestoneClaimNumber,
        postLimitOffer
    };
}

const defaultCatalog = createOfferCatalog(DIYA_OFFERS);

module.exports = {
    ...defaultCatalog,
    STANDARD_PRIZE_LIMIT,
    createOfferCatalog
};
