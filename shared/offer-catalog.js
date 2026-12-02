"use strict";

/*
 * ==========================================================================
 * DIYA GOLD & DIAMONDS: SERVER-SIDE OFFER ALLOW-LIST
 * ==========================================================================
 *
 * The backend accepts a claim only when its offerId is listed here AND its
 * label matches (after normalisation: HTML tags removed, "₹" read as "Rs.",
 * whitespace collapsed, case ignored).
 *
 * TODO(DIYA OFFERS): enter the final Diya offers here. Keep this list in sync with
 * REWARD_POOL in BOTH script.js and diwali.js (same id, same label text).
 * test/offer-pool-consistency.test.js fails if the three lists drift apart.
 *
 * Entry format:
 *   { id: "stable_offer_id_v1", label: "Offer text exactly as shown to the customer" }
 *
 * Rules:
 *   - Never reuse or rename an id once customers have claimed it. Add a new id instead.
 *   - To retire an offer while keeping old claims readable, keep the entry and add
 *     `claimable: false`.
 *
 * Until offers are supplied this list is intentionally empty, so every claim is
 * rejected with INVALID_OFFER_ID / INVALID_OFFER.
 */
const DIYA_OFFERS = [
    // TEMPORARY DEMO OFFERS: not approved live promotions; replace before going live.
    // Claims for these are stored with offer_id values starting "demo_", so they can be
    // identified and removed later.
    { id: "demo_gold_shopping_5pct_v1", label: "Gold Shopping Special 5% OFF" },
    { id: "demo_diamond_celebration_10pct_v1", label: "Diamond Celebration 10% OFF" },
    { id: "demo_diya_exclusive_15pct_v1", label: "Diya Exclusive Reward 15% OFF" },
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

    return { offers, getOfferById, normalizeOfferLabel, resolveClaimableOffer };
}

const defaultCatalog = createOfferCatalog(DIYA_OFFERS);

module.exports = {
    ...defaultCatalog,
    createOfferCatalog
};
