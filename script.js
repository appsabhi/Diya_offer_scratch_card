/* ==========================================================================
   DIYA GOLD & DIAMONDS - SCRATCH CARD CAMPAIGN - CLIENT LOGIC
   ========================================================================== */

// --- CONFIGURATION SECTION ---
// Production and Express-hosted local pages use a same-origin API path. When
// the page is previewed from a separate local static server, retain the page's
// current hostname (including a LAN IP) and use the local API port instead of
// incorrectly resolving /api against that preview server.
const isLocalNetworkHost = hostname =>
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "::1" ||
    /\.local$/i.test(hostname) ||
    /^192\.168\./.test(hostname) ||
    /^10\./.test(hostname) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(hostname);
const BACKEND_API_URL = isLocalNetworkHost(window.location.hostname) && window.location.port !== "5000"
    ? `${window.location.protocol}//${window.location.hostname}:5000/api/claims`
    : "/api/claims";
const BACKEND_ALLOCATE_URL = BACKEND_API_URL.replace(/\/api\/claims$/, "/api/allocate");
// ==========================================================================
// REWARD POOL CONFIGURATION
//
// Keep this list aligned (same id and label text) with:
//   - DIYA_OFFERS in shared/offer-catalog.js (the server-side allow-list)
// test/offer-pool-consistency.test.js fails if these lists drift apart.
//
// Actual prize allocation (one prize per visitor; equal 25% probability for the
// first 300 participants, Gold Coin from participant 301 onward) is performed
// securely on the backend via /api/allocate.
// ==========================================================================
const REWARD_POOL = [
    { id: "appachatti_v1",   label: "Congratulations! You've Won an Appachatti",  coupon: null, isWinner: true },
    { id: "frypan_v1",       label: "Congratulations! You've Won a Frypan",       coupon: null, isWinner: true },
    { id: "tawa_v1",         label: "Congratulations! You've Won a Tawa",         coupon: null, isWinner: true },
    { id: "push_chopper_v1", label: "Congratulations! You've Won a Push Chopper", coupon: null, isWinner: true },
    { id: "gold_coin_v1",    label: "Congratulations! You've Won a Gold Coin",    coupon: null, isWinner: true }
];

const OFFER_PRODUCT_IMAGES = {
    appachatti_v1: { src: "assets/offers/appachatti.png", alt: "Appachatti" },
    push_chopper_v1: { src: "assets/offers/push-chopper.png", alt: "Push Chopper" },
    tawa_v1: { src: "assets/offers/tawa.png", alt: "Tawa" },
    frypan_v1: { src: "assets/offers/frypan.png", alt: "Frypan" },
    gold_coin_v1: { src: "assets/offers/gold-coin.png", alt: "Gold Coin" }
};

function getOfferProductImage(reward) {
    if (!reward) return null;
    if (reward.id && OFFER_PRODUCT_IMAGES[reward.id]) {
        return OFFER_PRODUCT_IMAGES[reward.id];
    }
    const label = String(reward.label || "").toLowerCase();
    if (label.includes("appachatti")) return OFFER_PRODUCT_IMAGES.appachatti_v1;
    if (label.includes("push chopper")) return OFFER_PRODUCT_IMAGES.push_chopper_v1;
    if (label.includes("tawa")) return OFFER_PRODUCT_IMAGES.tawa_v1;
    if (label.includes("frypan")) return OFFER_PRODUCT_IMAGES.frypan_v1;
    if (label.includes("gold coin")) return OFFER_PRODUCT_IMAGES.gold_coin_v1;
    return null;
}

// Holds the ONE reward assigned for this session. Set once on page load.
let sessionReward = null;
let allocationFailed = false;

const DEV_MODE = window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost';

function isLocalDevResetAllowed() {
    return DEV_MODE && (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost');
}

const VISITOR_KEY = "diya_visitor_id";

// Safe Storage Helper with memory fallback for iOS Safari / Mobile Firefox Private Browsing
const memoryStorage = {};
const safeStorage = {
    getItem(key) {
        try {
            return localStorage.getItem(key);
        } catch (e) {
            console.warn("[Diya] Storage getItem fallback:", e);
            return memoryStorage[key] || null;
        }
    },
    setItem(key, value) {
        try {
            localStorage.setItem(key, value);
        } catch (e) {
            console.warn("[Diya] Storage setItem fallback:", e);
            memoryStorage[key] = String(value);
        }
    },
    removeItem(key) {
        try {
            localStorage.removeItem(key);
        } catch (e) {
            console.warn("[Diya] Storage removeItem fallback:", e);
            delete memoryStorage[key];
        }
    }
};

let visitorId = null;

/**
 * Generates a stable unique anonymous visitor/session identifier.
 */
function generateVisitorId() {
    const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    let result = "";
    for (let i = 0; i < 16; i++) {
        result += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return result;
}

const TEN_DAYS_MS = 10 * 24 * 60 * 60 * 1000;

/**
 * Helper to get the reward storage key for the current visitor.
 */
function getRewardStorageKey() {
    return `diya_campaign_reward_id_${visitorId || "fallback"}`;
}

function getRewardLabelStorageKey() {
    return `diya_campaign_reward_label_${visitorId || "fallback"}`;
}

function getRewardCouponStorageKey() {
    return `diya_campaign_reward_coupon_${visitorId || "fallback"}`;
}

function getRewardTokenStorageKey() {
    return `diya_campaign_alloc_token_${visitorId || "fallback"}`;
}

/**
 * Helper to get the scratch revealed storage key for the current visitor.
 */
function getRevealedStorageKey() {
    return `diya_campaign_scratch_revealed_${visitorId || "fallback"}`;
}

/**
 * Offer-specific claimed state, keyed by normalized mobile number and offer ID.
 */
function getClaimedStorageKey(
    offerId = sessionReward && sessionReward.id,
    mobileNumber = safeStorage.getItem("diya_claimed_mobile")
) {
    return window.DiyaClaimState.offerClaimedKey(mobileNumber, offerId);
}

function getClaimedAtStorageKey(
    offerId = sessionReward && sessionReward.id,
    mobileNumber = safeStorage.getItem("diya_claimed_mobile")
) {
    return window.DiyaClaimState.offerClaimedAtKey(mobileNumber, offerId);
}

/**
 * Checks whether the visitor has successfully claimed their reward.
 */
function isClaimedState(offerId = sessionReward && sessionReward.id) {
    if (!offerId) return false;
    try {
        const mobileNumber = safeStorage.getItem("diya_claimed_mobile");
        if (!mobileNumber) return false;
        const claimKey = window.DiyaClaimState.offerClaimedKey(mobileNumber, offerId);
        return Boolean(claimKey && safeStorage.getItem(claimKey) === "true");
    } catch (e) {
        console.warn("[Diya] Error reading claimed state:", e);
        return false;
    }
}

/**
 * Checks whether the campaign has expired (from Feb 1, 2027 00:00:00 Asia/Kolkata).
 */
function isOfferExpired() {
    try {
        if (window.DiyaClaimState && typeof window.DiyaClaimState.isCampaignExpired === "function") {
            return window.DiyaClaimState.isCampaignExpired();
        }
        return Date.now() >= Date.parse("2027-02-01T00:00:00+05:30");
    } catch (e) {
        console.warn("[Diya] Error checking offer expiration:", e);
        return false;
    }
}

/**
 * Updates the Success screen UI elements based on the campaign validity status.
 */
function updateExpiryUI() {
    const expired = isOfferExpired();
    
    const successTitleEl = document.querySelector(".success-title");
    const successIconWrapper = document.querySelector(".success-icon-wrapper");
    const ticketValidityPhrase = document.getElementById("ticket-validity-phrase");
    const ticketHeader = document.querySelector(".ticket-header");
    const ticketCard = document.querySelector(".ticket-card");
    const ticketInstaInstruction = document.getElementById("ticket-instagram-instruction");

    if (expired) {
        if (successTitleEl) {
            successTitleEl.innerText = "SORRY, YOU JUST MISSED IT!";
            successTitleEl.style.color = "#ff8a80"; // soft red: readable on the violet success screen
        }
        if (successIconWrapper) {
            successIconWrapper.style.background = "rgba(168, 46, 46, 0.1)";
            successIconWrapper.style.color = "#ff8a80";
            successIconWrapper.innerHTML = `<span style="font-size: 30px; line-height: 1; display: inline-block;">😟</span>`;
        }
        if (ticketHeader) {
            ticketHeader.innerText = "OFFER EXPIRED ";
            ticketHeader.style.background = "linear-gradient(135deg, #a82e2e 0%, #d32f2f 100%)";
            ticketHeader.style.color = "#ffffff";
        }
        if (ticketValidityPhrase) {
            ticketValidityPhrase.innerHTML = `
              
                This offer was valid until January 31, 2027 and has now expired.`;
        }
        if (ticketCard) {
            ticketCard.style.borderColor = "rgba(168, 46, 46, 0.4)";
        }
        if (ticketInstaInstruction) {
            ticketInstaInstruction.style.display = "none";
        }
    } else {
        if (successTitleEl) {
            successTitleEl.innerText = "Offer Successfully Claimed!";
            successTitleEl.style.color = "";
        }
        if (successIconWrapper) {
            successIconWrapper.style.background = "";
            successIconWrapper.style.color = "";
            successIconWrapper.innerHTML = `
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" class="success-svg">
                    <polyline points="20 6 9 17 4 12"></polyline>
                </svg>`;
        }
        if (ticketHeader) {
            ticketHeader.innerText = "";
            ticketHeader.style.background = "";
            ticketHeader.style.color = "";
        }
        if (ticketValidityPhrase) {
            ticketValidityPhrase.innerText = "GRAB YOUR OFFER - VALID UNTIL JANUARY 31, 2027!";
        }
        if (ticketCard) {
            ticketCard.style.borderColor = "";
        }
        if (ticketInstaInstruction) {
            ticketInstaInstruction.style.display = "flex";
        }
    }
}

/**
 * Persists the successfully claimed state and claim timestamp for the visitor.
 */
function setClaimedState(mobileNumber, offerId = sessionReward && sessionReward.id) {
    try {
        const now = Date.now();
        if (!offerId) return;
        if (mobileNumber) {
            safeStorage.setItem("diya_claimed_mobile", String(mobileNumber).trim());
        }
        const claimKey = window.DiyaClaimState.offerClaimedKey(mobileNumber, offerId);
        if (!claimKey) return;
        safeStorage.setItem(claimKey, "true");
        if (sessionReward) {
            if (sessionReward.id === offerId) {
                safeStorage.setItem(getRewardStorageKey(), offerId);
                safeStorage.setItem(getRewardLabelStorageKey(), sessionReward.label);
                if (sessionReward.coupon) {
                    safeStorage.setItem(getRewardCouponStorageKey(), sessionReward.coupon);
                }
            }
        }
        const claimAtKey = getClaimedAtStorageKey(offerId, mobileNumber);
        if (!safeStorage.getItem(claimAtKey)) {
            safeStorage.setItem(claimAtKey, now.toString());
        }
        console.log("[Diya] Persisted claimed success state for visitor:", visitorId, "| Claimed at:", new Date(now).toLocaleString());
    } catch (e) {
        console.warn("[Diya] Error persisting claimed state:", e);
    }
}

/**
 * Clears local campaign state for the current visitor (used for dev reset).
 */
function clearLocalState() {
    if (!isLocalDevResetAllowed()) return false;

    try {
        if (visitorId) {
            const assignedRewardId = safeStorage.getItem(getRewardStorageKey());
            safeStorage.removeItem(getRewardStorageKey());
            safeStorage.removeItem(getRewardLabelStorageKey());
            safeStorage.removeItem(getRewardCouponStorageKey());
            safeStorage.removeItem(getRewardTokenStorageKey());
            safeStorage.removeItem(getRevealedStorageKey());
            const assignedClaimKey = getClaimedStorageKey(assignedRewardId);
            const assignedClaimAtKey = getClaimedAtStorageKey(assignedRewardId);
            const currentClaimKey = getClaimedStorageKey(sessionReward && sessionReward.id);
            const currentClaimAtKey = getClaimedAtStorageKey(sessionReward && sessionReward.id);
            if (assignedClaimKey) safeStorage.removeItem(assignedClaimKey);
            if (assignedClaimAtKey) safeStorage.removeItem(assignedClaimAtKey);
            if (currentClaimKey) safeStorage.removeItem(currentClaimKey);
            if (currentClaimAtKey) safeStorage.removeItem(currentClaimAtKey);
            safeStorage.removeItem("diya_claimed_mobile");
            console.log("[Diya] Cleared local campaign state for visitor:", visitorId);
        }
    } catch (e) {
        console.warn("[Diya] Error clearing campaign state:", e);
    }
    sessionReward = null;
    return true;
}

/**
 * Resolves visitor identity and assigns or restores their campaign reward.
 */
async function initializeReward() {
    // 1. Resolve or generate visitorId
    try {
        visitorId = safeStorage.getItem(VISITOR_KEY);
        if (!visitorId) {
            visitorId = generateVisitorId();
            safeStorage.setItem(VISITOR_KEY, visitorId);
            console.log("[Diya] Generated new visitor identity:", visitorId);
        } else {
            console.log("[Diya] Restored existing visitor identity:", visitorId);
        }
    } catch (e) {
        console.warn("[Diya] Error accessing storage for visitor identity:", e);
        if (!visitorId) visitorId = "fallback";
    }

    let savedRewardId = null;
    let savedRewardLabel = null;
    let savedRewardCoupon = null;
    let savedAllocationToken = null;

    // 2. Restore existing reward if already assigned to this visitor
    try {
        savedRewardId = safeStorage.getItem(getRewardStorageKey());
        savedRewardLabel = safeStorage.getItem(getRewardLabelStorageKey());
        savedRewardCoupon = safeStorage.getItem(getRewardCouponStorageKey());
        savedAllocationToken = safeStorage.getItem(getRewardTokenStorageKey());

        if (savedRewardId) {
            if (isClaimedState(savedRewardId)) {
                const claimedPoolReward = REWARD_POOL.find(item => item.id === savedRewardId);
                if (claimedPoolReward) {
                    sessionReward = claimedPoolReward;
                    console.log("[Diya] Restored claimed reward for visitor:", sessionReward.label);
                    return;
                }
                if (savedRewardLabel) {
                    sessionReward = {
                        id: savedRewardId,
                        label: savedRewardLabel,
                        coupon: savedRewardCoupon || null,
                        isWinner: true
                    };
                    console.log("[Diya] Restored claimed saved reward label for visitor:", sessionReward.label);
                    return;
                }
            } else {
                const foundReward = REWARD_POOL.find(item => item.id === savedRewardId);
                if (foundReward && savedAllocationToken) {
                    sessionReward = foundReward;
                    console.log("[Diya] Restored active reward for visitor:", sessionReward.label);
                    return;
                } else {
                    safeStorage.removeItem(getRevealedStorageKey());
                    safeStorage.removeItem(getRewardStorageKey());
                    safeStorage.removeItem(getRewardLabelStorageKey());
                    safeStorage.removeItem(getRewardTokenStorageKey());
                    console.log("[Diya] Previous reward is no longer active or lacks allocation token. Requesting backend allocation.");
                }
            }
        }
    } catch (e) {
        console.warn("[Diya] Error accessing storage for saved reward:", e);
    }

    // 3. Allocate a single prize securely on the backend
    try {
        allocationFailed = false;
        const controller = (typeof AbortController !== "undefined") ? new AbortController() : null;
        const timer = setTimeout(() => {
            if (controller) controller.abort();
        }, 15000);

        const response = await fetch(BACKEND_ALLOCATE_URL, {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                visitorId,
                allocationToken: savedAllocationToken || undefined
            }),
            signal: controller ? controller.signal : undefined
        }).finally(() => clearTimeout(timer));

        const data = await response.json().catch(() => null);
        if (!response.ok || !data || !data.success || !data.offer || !data.offer.id || !data.allocationToken) {
            throw new Error((data && data.error) || "Prize allocation failed.");
        }

        const matchedPoolOffer = REWARD_POOL.find(item => item.id === data.offer.id);
        sessionReward = matchedPoolOffer || {
            id: data.offer.id,
            label: data.offer.label,
            coupon: null,
            isWinner: true
        };

        try {
            safeStorage.setItem(getRewardStorageKey(), sessionReward.id);
            safeStorage.setItem(getRewardLabelStorageKey(), sessionReward.label);
            safeStorage.setItem(getRewardTokenStorageKey(), data.allocationToken);
            console.log("[Diya] Backend assigned prize for visitor:", sessionReward.label);
        } catch (e) {
            console.warn("[Diya] Error saving reward to storage:", e);
        }
    } catch (err) {
        console.error("[Diya] Backend prize allocation failed:", err);
        allocationFailed = true;
        sessionReward = null;
    }
}

/**
 * Strips HTML tags (like <br>) from a label string for clean plain-text output.
 */
function stripHtml(htmlStr) {
    if (!htmlStr) return "";
    return htmlStr.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Success ticket only: shows the offer name and the discount as two separate lines.
 * Handles REWARD_POOL labels ("Gold Shopping Special <br> 5% OFF") and plain labels
 * restored from the database for returning customers ("Gold Shopping Special 5% OFF").
 * Text is inserted as text (never as HTML). Display only; offer data is unchanged.
 */
function renderTicketOffer(el, label) {
    const plain = String(label || "")
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<[^>]*>/g, " ");
    const lines = plain.split("\n").map(line => line.replace(/\s+/g, " ").trim()).filter(Boolean);
    let name = lines.join(" ");
    let discount = "";
    if (lines.length >= 2) {
        discount = lines.pop();
        name = lines.join(" ");
    } else {
        const match = name.match(/^(.*?)\s*((?:₹|Rs\.?)\s?\d[\d,]*\s*OFF|\d+(?:\.\d+)?\s*%\s*OFF)$/i);
        if (match && match[1]) {
            name = match[1];
            discount = match[2];
        }
    }

    el.replaceChildren();
    const nameEl = document.createElement("span");
    nameEl.className = "ticket-offer-name";
    nameEl.textContent = name;
    el.appendChild(nameEl);
    if (discount) {
        const discountEl = document.createElement("span");
        discountEl.className = "ticket-offer-discount";
        discountEl.textContent = discount;
        el.appendChild(discountEl);
    }
}

/**
 * Writes the assigned sessionReward into every DOM element that
 * displays the offer label or coupon code.
 * Must be called ONCE after selectSessionReward(), before any user interaction.
 */
function applyRewardToDOM() {
    const r = sessionReward;
    if (!r) return;

    // ---- Offer terms lines (scratch card + success ticket) ----
    const showTerms = Boolean(r.terms);
    document.querySelectorAll(".offer-terms-line").forEach(el => {
        el.textContent = showTerms ? r.terms : "";
        el.hidden = !showTerms;
    });

    // ---- Offer label elements (always updated) ----
    // Reveal layer inside scratch card
    const offerAmountEl       = document.querySelector(".offer-amount");
    // Congrats overlay (inside scratch card, appears after reveal)
    const overlayOfferEl      = document.querySelector(".congrats-overlay-offer");
    // Screen 2 congratulations section
    const congratsOfferAmtEl  = document.querySelector(".congrats-offer-amount");
    // Success ticket screen
    const ticketPercentEl     = document.querySelector(".ticket-percent");
    // Form submit button text
    const btnSubmitTextEl     = document.querySelector("#btn-submit-form .btn-text");

    if (offerAmountEl)       offerAmountEl.innerHTML       = r.label;
    if (overlayOfferEl)      overlayOfferEl.innerHTML      = r.label;
    if (congratsOfferAmtEl)  congratsOfferAmtEl.innerHTML  = r.label;
    if (ticketPercentEl)     renderTicketOffer(ticketPercentEl, r.label);
    if (btnSubmitTextEl)     btnSubmitTextEl.innerText     = r.isWinner
        ? "CLAIM OFFER"
        : "SUBMIT DETAILS";

    const isGoldCoinReward = r.id === "gold_coin_v1";
    [offerAmountEl, overlayOfferEl, congratsOfferAmtEl, ticketPercentEl].forEach(el => {
        if (el) el.classList.toggle("reward-gold-coin", isGoldCoinReward);
    });

    // ---- Product image in revealed offer section ----
    const productImage = getOfferProductImage(r);
    const revealLayerEl = document.querySelector(".offer-reveal-layer");
    const revealProductImgEl = document.querySelector(".offer-product-img");
    const overlayContentEl = document.querySelector(".congrats-overlay-content");
    const overlayProductImgEl = document.querySelector(".congrats-overlay-product-img");
    const ticketBodyEl = document.querySelector("#screen-success .ticket-body");
    const ticketProductImgEl = document.querySelector(".ticket-product-img");

    [
        [revealLayerEl, revealProductImgEl],
        [overlayContentEl, overlayProductImgEl],
        [ticketBodyEl, ticketProductImgEl]
    ].forEach(([containerEl, imgEl]) => {
        if (containerEl) {
            containerEl.classList.toggle("has-product-image", Boolean(productImage));
        }
        if (imgEl) {
            if (productImage) {
                imgEl.src = productImage.src;
                imgEl.alt = productImage.alt;
                imgEl.hidden = false;
            } else {
                imgEl.removeAttribute("src");
                imgEl.alt = "";
                imgEl.hidden = true;
            }
        }
    });

    // Reveal layer headers & badge
    const offerCongratsEl     = document.getElementById("offer-congrats");
    const offerDescEl         = document.querySelector(".offer-reveal-layer .offer-desc");
    const offerBadgeEl        = document.querySelector(".offer-reveal-layer .offer-badge");

    if (r.isWinner) {
        if (offerCongratsEl) offerCongratsEl.style.display = "";
        if (offerDescEl)     offerDescEl.style.display     = "";
        if (offerBadgeEl)    offerBadgeEl.style.display    = "";
    } else {
        if (offerCongratsEl) offerCongratsEl.style.display = "none";
        if (offerDescEl)     offerDescEl.style.display     = "none";
        if (offerBadgeEl)    offerBadgeEl.style.display    = "none";
    }

    // ---- Coupon code elements ----
    // Flag to control customer-facing coupon code visibility (set to false to temporarily hide coupon UI)
    const SHOW_COUPON_CODE = false;

    // Reveal layer coupon
    const revealCouponParent  = document.querySelector(".offer-reveal-layer .revealed-coupon");
    const revealCouponCode    = document.querySelector(".offer-reveal-layer .coupon-code");
    // Overlay coupon (inside congrats overlay)
    const overlayCouponParent = document.querySelector(".congrats-overlay-coupon");
    const overlayCouponCode   = document.querySelector(".congrats-overlay-coupon .coupon-code");
    // Screen 2 coupon
    const congratsCouponParent= document.querySelector(".congrats-coupon");
    const congratsCouponCode  = document.querySelector(".congrats-coupon .coupon-code");
    // Success screen coupon
    const successCouponCode   = document.getElementById("success-coupon-code");
    const ticketCouponBox     = document.querySelector(".ticket-coupon-box");

    if (SHOW_COUPON_CODE && r.isWinner && r.coupon) {
        // Winner: show all coupon elements with the correct code
        if (revealCouponParent)   revealCouponParent.style.display   = "";
        if (revealCouponCode)     revealCouponCode.innerText         = r.coupon;
        if (overlayCouponParent)  overlayCouponParent.style.display  = "";
        if (overlayCouponCode)    overlayCouponCode.innerText        = r.coupon;
        if (congratsCouponParent) congratsCouponParent.style.display = "";
        if (congratsCouponCode)   congratsCouponCode.innerText       = r.coupon;
        if (successCouponCode)    successCouponCode.innerText        = r.coupon;
        if (ticketCouponBox)      ticketCouponBox.style.display      = "";
    } else {
        // Hide coupon sections gracefully while keeping r.coupon intact for backend & future toggle
        if (revealCouponParent)   revealCouponParent.style.display   = "none";
        if (overlayCouponParent)  overlayCouponParent.style.display  = "none";
        if (congratsCouponParent) congratsCouponParent.style.display = "none";
        if (ticketCouponBox)      ticketCouponBox.style.display      = "none";
        // Store coupon code element text internally if needed for clipboard/future use
        if (successCouponCode)    successCouponCode.innerText        = r.coupon || "";
    }
}

document.addEventListener("DOMContentLoaded", async () => {
    
    // --- Screen Navigation Elements ---
    const screenScratch = document.getElementById("screen-scratch");
    const screenInstagram = document.getElementById("screen-instagram");
    const screenForm = document.getElementById("screen-form");
    const screenSuccess = document.getElementById("screen-success");

    // --- Buttons & Action Elements ---
    const btnRestart = document.getElementById("btn-restart");
    const btnDevReset = document.getElementById("btn-dev-reset");
    const btnCopyCode = document.getElementById("btn-copy-code");
    const copyText = document.getElementById("copy-text");

    // The reset control is exposed only on the app's existing localhost dev mode.
    if (btnDevReset) {
        if (isLocalDevResetAllowed()) {
            document.body.appendChild(btnDevReset);
            btnDevReset.hidden = false;
            btnDevReset.addEventListener("click", () => {
                if (!isLocalDevResetAllowed()) return;
                if (!window.confirm("Reset this local scratch-card test session?")) return;
                if (clearLocalState()) window.location.reload();
            });
        } else {
            btnDevReset.remove();
        }
    }
    
    // --- Congratulations Step Elements ---
    const btnClaimOffer = document.getElementById("btn-claim-offer");
    const btnBackToScratch = document.getElementById("btn-back-to-scratch");
    const btnBackToInstagram = document.getElementById("btn-back-to-instagram");

    // --- Form Elements ---
    const customerForm = document.getElementById("customer-form");
    const inputName = document.getElementById("input-name");
    const inputMobile = document.getElementById("input-mobile");
    const inputEmail = document.getElementById("input-email");
    const inputBranch = document.getElementById("input-branch");
    const branchSelectTrigger = document.getElementById("branch-select-trigger");
    const branchSelectValue = document.getElementById("branch-select-value");
    const branchOptions = document.getElementById("branch-options");
    const btnSubmitForm = document.getElementById("btn-submit-form");
    const formLoader = document.getElementById("form-loader");
    const btnInstagramFollow = document.getElementById("btn-instagram-follow");
    const instagramStatusText = document.getElementById("instagram-status-text");
    const instagramInitialState = document.getElementById("instagram-initial-state");
    const instagramSuccessState = document.getElementById("instagram-success-state");

    // --- Scratch Canvas Elements ---
    const canvas = document.getElementById("scratch-canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const progressBarFill = document.getElementById("progress-bar-fill");
    const scratchProgressText = document.getElementById("scratch-progress-text");
    const scratchProgressArea = document.getElementById("scratch-progress-area");
    const scratchContinueArea = document.getElementById("scratch-continue-area");
    const btnScratchContinue = document.getElementById("btn-scratch-continue");
    const congratsOverlay = document.getElementById("congrats-overlay");

    // --- State Variables ---
    let isDrawing = false;
    let lastX = 0;
    let lastY = 0;
    let isRevealed = false;
    let lastPercentCheck = 0;
    let scratchProgress = 0;
    let hasScratched = false;
    let isInstagramClicked = false;

    // --- Confetti Variables & Setup ---
    const confettiCanvas = document.getElementById("confetti-canvas");
    const confettiCtx = confettiCanvas.getContext("2d");
    let confettiParticles = [];
    let isConfettiRunning = false;
    let confettiAnimationId = null;

    /**
     * Instantly positions viewport at the card section without any visible scrolling animation.
     */
    function scrollToCard(targetScreen) {
        const target = targetScreen || document.querySelector(".screen-card.active");
        if (!target) return;
        
        const cardEl = target.querySelector(".scratch-card-outer, .form-ticket-card, .ticket-card, .congrats-step-card") || target;
        if (cardEl) {
            const rect = cardEl.getBoundingClientRect();
            const scrollTop = window.pageYOffset || document.documentElement.scrollTop;
            const targetTop = rect.top + scrollTop - 16;
            
            window.scrollTo({
                top: Math.max(0, targetTop),
                behavior: "instant"
            });
        }
    }

    // ==========================================================================
    // 1. SCREEN TRANSITION CONTROLLER
    // ==========================================================================
    function showScreen(targetScreen) {
        // Enforce that customers who already claimed can NEVER see the scratch card or form
        if (isClaimedState() && targetScreen !== screenSuccess) {
            targetScreen = screenSuccess;
        }

        const screens = [screenScratch, screenInstagram, screenForm, screenSuccess];
        
        screens.forEach(s => {
            if (s === targetScreen) {
                s.classList.remove("hidden");
                // Trigger reflow for transition animation
                void s.offsetWidth;
                s.classList.add("active");
            } else {
                s.classList.remove("active");
                s.classList.add("hidden");
            }
        });

        if (targetScreen === screenSuccess) {
            updateExpiryUI();
        }

        // Instantly focus the card section without visible scrolling animation
        scrollToCard(targetScreen);
    }

    // ==========================================================================
    // 3. CANVAS SCRATCH CARD LOGIC
    // ==========================================================================
    function initScratchCanvas() {
        // No offers configured yet: show the cover but keep it locked.
        if (!sessionReward) {
            showOffersComingSoonState();
            return;
        }

        // Check if already revealed in persistent storage
        let savedRevealed = false;
        try {
            savedRevealed = safeStorage.getItem(getRevealedStorageKey()) === "true";
        } catch (e) {
            console.warn(e);
        }

        if (savedRevealed) {
            isRevealed = true;
            scratchProgress = 100;
            progressBarFill.style.width = "100%";
            scratchProgressText.innerText = sessionReward.isWinner ? "Revealed! 🎉" : "Revealed! 🍀";
            canvas.style.opacity = "0";
            canvas.style.pointerEvents = "none";
            
            if (congratsOverlay) {
                if (sessionReward.isWinner) {
                    congratsOverlay.classList.remove("hidden");
                    congratsOverlay.classList.add("show");
                } else {
                    congratsOverlay.classList.add("hidden");
                    congratsOverlay.classList.remove("show");
                }
            }
            if (scratchProgressArea) {
                scratchProgressArea.classList.add("hidden");
            }
            if (scratchContinueArea) {
                scratchContinueArea.classList.add("hidden");
            }
            return;
        }

        // Reset properties
        isRevealed = false;
        scratchProgress = 0;
        progressBarFill.style.width = "0%";
        scratchProgressText.innerText = "Scratch: 0%";
        canvas.style.opacity = "1";
        canvas.style.pointerEvents = "auto";

        // Reset congratulations overlay
        if (congratsOverlay) {
            congratsOverlay.classList.add("hidden");
            congratsOverlay.classList.remove("show");
        }
        
        // Reset progress/continue button visibility
        if (scratchProgressArea && scratchContinueArea) {
            scratchProgressArea.classList.remove("hidden");
            scratchContinueArea.classList.add("hidden");
        }

        // Size the canvas backing bitmap to match the rendered container aspect ratio
        // so the cover artwork is never stretched on desktop (1:1) or mobile (7:9).
        syncScratchCanvasSize({ redraw: true });

        // Web fonts may finish loading after the first paint. Redraw the cover once
        // they are ready, but only if the visitor has not started scratching.
        if (document.fonts && document.fonts.ready) {
            document.fonts.ready.then(() => {
                if (!hasScratched && !isRevealed) {
                    syncScratchCanvasSize({ redraw: false });
                    drawScratchCover();
                }
            });
        }
    }

    function syncScratchCanvasSize({ redraw = true } = {}) {
        const container = canvas.parentElement;
        const rect = container ? container.getBoundingClientRect() : canvas.getBoundingClientRect();
        const cssWidth = rect.width || 260;
        const cssHeight = rect.height || 260;
        const targetWidth = 300;
        const targetHeight = Math.max(1, Math.round(targetWidth * (cssHeight / cssWidth)));

        if (canvas.width === targetWidth && canvas.height === targetHeight) {
            if (redraw && !isRevealed) drawScratchCover();
            return false;
        }

        canvas.width = targetWidth;
        canvas.height = targetHeight;

        if (redraw && !isRevealed) {
            drawScratchCover();
        }
        return true;
    }

    window.addEventListener("resize", () => {
        if (!hasScratched && !isRevealed) {
            syncScratchCanvasSize({ redraw: true });
        }
    });

    /**
     * Shown while REWARD_POOL is empty: the cover is drawn, scratching is locked
     * and the progress line explains that offers are on the way.
     */
    function showOffersComingSoonState() {
        isRevealed = false;
        syncScratchCanvasSize({ redraw: true });
        canvas.style.pointerEvents = "none";
        canvas.style.cursor = "default";
        if (congratsOverlay) {
            congratsOverlay.classList.add("hidden");
            congratsOverlay.classList.remove("show");
        }
        if (scratchProgressArea) scratchProgressArea.classList.remove("hidden");
        if (progressBarFill) progressBarFill.style.width = "0%";
        if (scratchProgressText) {
            scratchProgressText.innerText = allocationFailed
                ? "Unable to load your surprise right now. Please check your connection and refresh."
                : "Exciting offers are coming soon. Please check back shortly.";
        }
    }

    function drawSparkle(x, y, r, alpha) {
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = "#fff6e3";
        ctx.beginPath();
        ctx.moveTo(x, y - r);
        ctx.quadraticCurveTo(x, y, x + r, y);
        ctx.quadraticCurveTo(x, y, x, y + r);
        ctx.quadraticCurveTo(x, y, x - r, y);
        ctx.quadraticCurveTo(x, y, x, y - r);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
    }

    function drawScratchCover() {
        const w = canvas.width;
        const h = canvas.height;
        const centerX = w / 2;
        const centerY = h / 2;

        ctx.save();
        ctx.globalCompositeOperation = "source-over";
        ctx.clearRect(0, 0, w, h);

        // Royal plum velvet base (Diya brand purple family)
        const grad = ctx.createLinearGradient(0, 0, w, h);
        grad.addColorStop(0, "#2c1240");
        grad.addColorStop(0.5, "#5a2a7f");
        grad.addColorStop(1, "#24103a");
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);

        // Soft velvet sheen
        const sheen = ctx.createRadialGradient(w * 0.3, h * 0.22, 10, w * 0.3, h * 0.22, w * 0.8);
        sheen.addColorStop(0, "rgba(255, 255, 255, 0.12)");
        sheen.addColorStop(1, "rgba(255, 255, 255, 0)");
        ctx.fillStyle = sheen;
        ctx.fillRect(0, 0, w, h);

        // Soft edge shading for depth (no pattern)
        const edge = ctx.createRadialGradient(centerX, centerY, w * 0.25, centerX, centerY, w * 0.75);
        edge.addColorStop(0, "rgba(0, 0, 0, 0)");
        edge.addColorStop(1, "rgba(12, 2, 22, 0.35)");
        ctx.fillStyle = edge;
        ctx.fillRect(0, 0, w, h);

        // Gold double frame
        const frameGrad = ctx.createLinearGradient(0, 0, w, h);
        frameGrad.addColorStop(0, "#997b4d");
        frameGrad.addColorStop(0.5, "#eac696");
        frameGrad.addColorStop(1, "#997b4d");
        ctx.strokeStyle = frameGrad;
        ctx.lineWidth = 1.25;
        ctx.strokeRect(14, 14, w - 28, h - 28);

        // Brilliant-cut gem outline (same geometry as assets/brand/gem-ornament.svg, scaled)
        const s = 1.45;
        const gx = centerX - 32 * s;
        const gy = centerY - 64;
        const P = (x, y) => [gx + x * s, gy + y * s];
        const gemFill = ctx.createLinearGradient(gx, gy, gx + 64 * s, gy + 44 * s);
        gemFill.addColorStop(0, "rgba(255, 246, 227, 0.22)");
        gemFill.addColorStop(1, "rgba(234, 198, 150, 0.06)");

        ctx.beginPath();
        ctx.moveTo(...P(14, 4));
        ctx.lineTo(...P(50, 4));
        ctx.lineTo(...P(62, 17));
        ctx.lineTo(...P(32, 44));
        ctx.lineTo(...P(2, 17));
        ctx.closePath();
        ctx.fillStyle = gemFill;
        ctx.fill();
        ctx.strokeStyle = "#eac696";
        ctx.lineWidth = 1.6;
        ctx.lineJoin = "round";
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(...P(2, 17)); ctx.lineTo(...P(62, 17));
        ctx.moveTo(...P(14, 4)); ctx.lineTo(...P(22, 17)); ctx.lineTo(...P(32, 4));
        ctx.lineTo(...P(42, 17)); ctx.lineTo(...P(50, 4));
        ctx.moveTo(...P(22, 17)); ctx.lineTo(...P(32, 44)); ctx.lineTo(...P(42, 17));
        ctx.strokeStyle = "rgba(234, 198, 150, 0.75)";
        ctx.lineWidth = 1.1;
        ctx.stroke();

        // A single restrained glint on the gem
        drawSparkle(gx + 64 * s, gy + 4, 6, 0.85);

        // Scratch instruction text
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.shadowColor = "rgba(0, 0, 0, 0.45)";
        ctx.shadowBlur = 4;
        ctx.shadowOffsetY = 1.5;
        if ("letterSpacing" in ctx) ctx.letterSpacing = "2px";

        ctx.fillStyle = "#fdfaf5";
        ctx.font = "600 18px 'REM', 'Rethink Sans', Arial, sans-serif";
        ctx.fillText("SCRATCH TO REVEAL", centerX, centerY + 34);

        if ("letterSpacing" in ctx) ctx.letterSpacing = "1.5px";
        ctx.fillStyle = "#eac696";
        ctx.font = "700 10px 'REM', 'Rethink Sans', Arial, sans-serif";
        ctx.fillText("YOUR DIYA SURPRISE AWAITS", centerX, centerY + 58);

        ctx.restore();
    }

    // Event Coordinators
    function getMousePos(e) {
        const rect = canvas.getBoundingClientRect();
        // Calculate coordinate scale in case canvas element width/height differs from css client width/height
        const scaleX = canvas.width / rect.width;
        const scaleY = canvas.height / rect.height;

        let clientX, clientY;
        
        if (e.touches && e.touches.length > 0) {
            clientX = e.touches[0].clientX;
            clientY = e.touches[0].clientY;
        } else {
            clientX = e.clientX;
            clientY = e.clientY;
        }

        return {
            x: (clientX - rect.left) * scaleX,
            y: (clientY - rect.top) * scaleY
        };
    }

    function startScratching(e) {
        if (isRevealed || !sessionReward) return;
        isDrawing = true;
        hasScratched = true;
        const pos = getMousePos(e);
        lastX = pos.x;
        lastY = pos.y;
    }

    function scratch(e) {
        if (!isDrawing || isRevealed) return;
        if (e.cancelable) e.preventDefault(); // Prevents dragging/scrolling on mobile devices

        const pos = getMousePos(e);
        
        ctx.save();
        ctx.globalCompositeOperation = 'destination-out'; // Transparent paint brush
        ctx.beginPath();
        ctx.moveTo(lastX, lastY);
        ctx.lineTo(pos.x, pos.y);
        ctx.lineWidth = 42; // Brush size
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();
        ctx.restore();

        lastX = pos.x;
        lastY = pos.y;

        // Perform throttled scratch percentage check
        const now = Date.now();
        if (now - lastPercentCheck > 120) {
            lastPercentCheck = now;
            checkScratchPercentage();
        }
    }

    function stopScratching() {
        if (isDrawing) {
            isDrawing = false;
            checkScratchPercentage(); // final check on release
        }
    }

    function checkScratchPercentage() {
        if (isRevealed) return;

        try {
            const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const pixels = imgData.data;
            const totalPixels = pixels.length / 4;
            let transparentPixels = 0;

            // Optimize: Check every 8th pixel (32 bytes jump) for fast responsive calculations
            for (let i = 3; i < pixels.length; i += 32) {
                if (pixels[i] === 0) {
                    transparentPixels++;
                }
            }

            // Multiplying back by 8 since we sampled 1/8th of pixels
            const percentage = Math.min(((transparentPixels * 8) / totalPixels) * 100, 100);
            
            scratchProgress = Math.round(percentage);
            progressBarFill.style.width = `${scratchProgress}%`;
            scratchProgressText.innerText = `Scratch: ${scratchProgress}%`;

            // Reveal threshold reached
            if (scratchProgress >= 50) {
                revealOffer();
            }
        } catch (err) {
            console.warn("[Diya] Error calculating scratch percentage:", err);
        }
    }

    function revealOffer() {
        isRevealed = true;
        isDrawing = false;
        
        progressBarFill.style.width = "100%";
        scratchProgressText.innerText = sessionReward.isWinner ? "Revealed! 🎉" : "Revealed! 🍀";

        // Save scratch revealed state to safeStorage
        try {
            safeStorage.setItem(getRevealedStorageKey(), "true");
        } catch (e) {
            console.warn(e);
        }

        // Smooth fade out animation for the canvas layer
        canvas.style.transition = "opacity 0.6s cubic-bezier(0.4, 0, 0.2, 1)";
        canvas.style.opacity = "0";
        canvas.style.pointerEvents = "none";

        // Confetti party only for winners
        if (sessionReward.isWinner) {
            triggerConfetti();
        }

        // Hide progress bar area cleanly when revealed (surrounding layout stays stable)
        if (scratchProgressArea) {
            scratchProgressArea.classList.add("hidden");
        }
        if (scratchContinueArea) {
            scratchContinueArea.classList.add("hidden");
        }

        // Animate congratulations overlay into view inside the scratch card only for winners
        if (sessionReward.isWinner && congratsOverlay) {
            congratsOverlay.classList.remove("hidden");
            // Force reflow to trigger scale transition animation
            void congratsOverlay.offsetWidth;
            congratsOverlay.classList.add("show");
        }

        // Enable the form submit button if winner
        if (sessionReward.isWinner && btnSubmitForm) {
            btnSubmitForm.disabled = false;
            btnSubmitForm.classList.remove("btn-locked");
        }
    }

    // Attach Scratch Canvas Event Listeners without duplicating touch + pointer events
    if (window.PointerEvent) {
        canvas.addEventListener("pointerdown", (e) => {
            if (e.pointerType === "touch" && e.cancelable) e.preventDefault();
            startScratching(e);
        });
        canvas.addEventListener("pointermove", scratch);
        window.addEventListener("pointerup", stopScratching);
        window.addEventListener("pointercancel", stopScratching);
    } else {
        canvas.addEventListener("mousedown", startScratching);
        canvas.addEventListener("mousemove", scratch);
        window.addEventListener("mouseup", stopScratching);

        canvas.addEventListener("touchstart", (e) => {
            if (e.cancelable) e.preventDefault();
            startScratching(e);
        }, { passive: false });
        canvas.addEventListener("touchmove", scratch, { passive: false });
        window.addEventListener("touchend", stopScratching);
        window.addEventListener("touchcancel", stopScratching);
    }

    // ==========================================================================
    // 4. VANILLA PARTY CONFETTI ANIMATION
    // ==========================================================================
    function resizeConfettiCanvas() {
        confettiCanvas.width = window.innerWidth;
        confettiCanvas.height = window.innerHeight;
    }

    class ConfettiParticle {
        constructor() {
            this.x = Math.random() * confettiCanvas.width;
            // Spawn above screen, or burst from edges
            const spawnFromEdge = Math.random() > 0.5;
            if (spawnFromEdge) {
                // Burst from bottom left/right corners
                this.x = Math.random() > 0.5 ? 20 : confettiCanvas.width - 20;
                this.y = confettiCanvas.height - 20;
                this.speedX = (Math.random() * 15 + 5) * (this.x < confettiCanvas.width / 2 ? 1 : -1);
                this.speedY = -(Math.random() * 20 + 15);
            } else {
                // Drop from top
                this.y = -20;
                this.speedX = Math.random() * 4 - 2;
                this.speedY = Math.random() * 5 + 3;
            }
            
            this.size = Math.random() * 8 + 6;
            
            // Diya jewellery palette: brand purples, antique & champagne gold, pearl white
            const colors = ['#683292', '#8a54b5', '#997b4d', '#c9a96a', '#eac696', '#ffffff'];
            this.color = colors[Math.floor(Math.random() * colors.length)];
            // Mix of ribbon strips and small faceted gems
            this.shape = Math.random() > 0.55 ? "gem" : "strip";
            
            this.rotation = Math.random() * 360;
            this.rotationSpeed = Math.random() * 10 - 5;
            this.gravity = 0.4;
            this.friction = 0.98;
            this.opacity = 1;
            this.fadeSpeed = Math.random() * 0.01 + 0.005;
        }

        update() {
            this.speedY += this.gravity;
            this.speedX *= this.friction;
            this.speedY *= this.friction;
            
            this.x += this.speedX;
            this.y += this.speedY;
            this.rotation += this.rotationSpeed;
            
            // Start fading out after dropping halfway
            if (this.y > confettiCanvas.height / 2) {
                this.opacity -= this.fadeSpeed;
            }
        }

        draw() {
            confettiCtx.save();
            confettiCtx.translate(this.x, this.y);
            confettiCtx.rotate((this.rotation * Math.PI) / 180);
            confettiCtx.globalAlpha = this.opacity;
            confettiCtx.fillStyle = this.color;
            
            if (this.shape === "gem") {
                // Small diamond (rhombus) gem
                const r = this.size * 0.55;
                confettiCtx.beginPath();
                confettiCtx.moveTo(0, -r);
                confettiCtx.lineTo(r * 0.7, 0);
                confettiCtx.lineTo(0, r);
                confettiCtx.lineTo(-r * 0.7, 0);
                confettiCtx.closePath();
                confettiCtx.fill();
            } else {
                // Rectangle/strip confetti shape
                confettiCtx.fillRect(-this.size / 2, -this.size / 4, this.size, this.size / 2);
            }
            confettiCtx.restore();
        }
    }

    function animateConfetti() {
        if (!isConfettiRunning) return;
        confettiCtx.clearRect(0, 0, confettiCanvas.width, confettiCanvas.height);

        // Update & Draw existing particles
        for (let i = confettiParticles.length - 1; i >= 0; i--) {
            const p = confettiParticles[i];
            p.update();
            p.draw();

            // Remove dead or off-screen particles
            if (p.opacity <= 0 || p.y > confettiCanvas.height + 20 || p.x < -20 || p.x > confettiCanvas.width + 20) {
                confettiParticles.splice(i, 1);
            }
        }

        // Limit maximum particle count to keep mobile performance buttery smooth
        if (confettiParticles.length > 0) {
            confettiAnimationId = requestAnimationFrame(animateConfetti);
        } else {
            isConfettiRunning = false;
            confettiCtx.clearRect(0, 0, confettiCanvas.width, confettiCanvas.height);
        }
    }

    function triggerConfetti() {
        resizeConfettiCanvas();
        confettiParticles = [];
        isConfettiRunning = true;
        
        // Spawn 100 particles for high density festive effect
        for (let i = 0; i < 110; i++) {
            confettiParticles.push(new ConfettiParticle());
        }

        if (confettiAnimationId) cancelAnimationFrame(confettiAnimationId);
        animateConfetti();
    }

    // Listen to resize to keep confetti canvas responsive
    window.addEventListener("resize", () => {
        if (isConfettiRunning) resizeConfettiCanvas();
    });

    // ==========================================================================
    // 5. REGISTRATION FORM VALIDATION & HANDLING
    // ==========================================================================
    
    // Clear validation error when typing
    [inputName, inputMobile, inputEmail].forEach(input => {
        input.addEventListener("input", () => {
            input.classList.remove("invalid");
        });
    });

    function closeBranchOptions() {
        if (!branchOptions || !branchSelectTrigger) return;
        branchOptions.classList.add("hidden");
        branchSelectTrigger.setAttribute("aria-expanded", "false");
        branchOptions.closest(".branch-select-wrapper").classList.remove("is-open");
    }

    if (branchSelectTrigger && branchOptions && inputBranch) {
        branchSelectTrigger.addEventListener("click", () => {
            const isOpen = !branchOptions.classList.contains("hidden");
            if (isOpen) {
                closeBranchOptions();
            } else {
                branchOptions.classList.remove("hidden");
                branchSelectTrigger.setAttribute("aria-expanded", "true");
                branchOptions.closest(".branch-select-wrapper").classList.add("is-open");
            }
        });

        branchOptions.addEventListener("click", event => {
            const option = event.target.closest(".branch-option");
            if (!option) return;

            const branch = option.dataset.branch;
            inputBranch.value = branch;
            branchSelectValue.textContent = branch;
            branchSelectTrigger.classList.remove("invalid");
            branchOptions.querySelectorAll(".branch-option").forEach(item => {
                item.setAttribute("aria-selected", String(item === option));
            });
            closeBranchOptions();
            branchSelectTrigger.focus();
        });

        document.addEventListener("click", event => {
            if (!event.target.closest(".branch-select-wrapper")) closeBranchOptions();
        });

        document.addEventListener("keydown", event => {
            if (event.key === "Escape") closeBranchOptions();
        });
    }

    // Clean formatting inputs for numbers
    inputMobile.addEventListener("input", (e) => {
        // Strip non-numbers
        e.target.value = e.target.value.replace(/\D/g, "");
    });

    function validateEmail(email) {
        const re = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
        return re.test(String(email).toLowerCase());
    }

    // Fetch timeout helper using AbortController with 15 second limit
    const fetchWithTimeout = (url, options = {}, timeoutMs = 15000) => {
        const controller = (typeof AbortController !== "undefined") ? new AbortController() : null;
        const signal = controller ? controller.signal : undefined;
        const timer = setTimeout(() => {
            if (controller) controller.abort();
        }, timeoutMs);

        return fetch(url, { ...options, signal })
            .finally(() => clearTimeout(timer));
    };

    function createClaimRequestError(message, { code, status } = {}) {
        const error = new Error(message);
        error.code = code;
        error.status = status;
        return error;
    }

    function claimSubmissionMessage(error) {
        if (error && error.name === "AbortError") {
            return "The request timed out. Please try again.";
        }
        if (error instanceof TypeError) {
            return isLocalNetworkHost(window.location.hostname)
                ? "Cannot reach the local server. Make sure this phone and computer are on the same Wi-Fi and the server is running."
                : "Unable to reach the server. Please check your connection and try again.";
        }
        if (error && (error.status === 503 || error.code === "DATABASE_NOT_READY")) {
            return "The service is temporarily unavailable. Please try again shortly.";
        }
        if (error && error.status >= 500) {
            return "The server could not save your claim. Please try again.";
        }
        if (error && error.code === "MOBILE_ONLY_CONSTRAINT_ACTIVE") {
            return "This offer cannot be claimed until the database update is complete.";
        }
        if (error && error.code === "INVALID_BRANCH") {
            return "Please select a valid Diya branch and try again.";
        }
        if (error && error.code === "INVALID_MOBILE_NUMBER") {
            return "Please enter a valid 10-digit mobile number.";
        }
        if (error && error.code === "INVALID_ALLOCATION_TOKEN") {
            return "Your prize session expired. Please refresh the page and try again.";
        }
        if (error && (error.code === "INVALID_OFFER_ID" || error.code === "RETIRED_OFFER_ID" || error.code === "UNKNOWN_OFFER")) {
            return "This offer is no longer available. Please refresh the page.";
        }
        if (error && error.code === "CAMPAIGN_EXPIRED") {
            return "This campaign ended on January 31, 2027.";
        }
        if (error && error.status >= 400) {
            return "Please review your details and try again.";
        }
        return "Unable to submit your claim. Please try again.";
    }

    function handleFormSubmit(e) {
        e.preventDefault();

        if (isOfferExpired()) {
            showTopPopup("This campaign ended on January 31, 2027.");
            return;
        }
        
        // Prevent duplicate simultaneous submissions
        if (btnSubmitForm.dataset.submitting === "true") return;
        btnSubmitForm.dataset.submitting = "true";

        // Use the session reward directly — single source of truth, never re-reads DOM
        const offerVal  = sessionReward ? stripHtml(sessionReward.label) : "Unknown";
        const couponVal = sessionReward ? (sessionReward.coupon || "") : "";
        
        const dynamicBtnText = (sessionReward && sessionReward.isWinner) ? "CLAIM OFFER" : "SUBMIT DETAILS";

        let isValid = true;

        // Validate Name
        if (inputName.value.trim().length < 2) {
            inputName.classList.add("invalid");
            isValid = false;
        } else {
            inputName.classList.remove("invalid");
        }

        // Validate Mobile Number (Valid 10-digit Indian mobile number starting with 6-9)
        const mobileVal = inputMobile.value.trim();
        const normalizedMobile = window.DiyaClaimState && window.DiyaClaimState.normalizeMobileNumber(mobileVal);
        if (!normalizedMobile) {
            inputMobile.classList.add("invalid");
            isValid = false;
        } else {
            inputMobile.classList.remove("invalid");
        }

        // Validate Email (Optional)
        const emailVal = inputEmail.value.trim();
        if (emailVal !== "" && !validateEmail(emailVal)) {
            inputEmail.classList.add("invalid");
            isValid = false;
        } else {
            inputEmail.classList.remove("invalid");
        }

        // Validate Branch
        const branchVal = inputBranch.value;
        if (!branchVal) {
            branchSelectTrigger.classList.add("invalid");
            isValid = false;
        } else {
            branchSelectTrigger.classList.remove("invalid");
        }

        if (!isValid) {
            delete btnSubmitForm.dataset.submitting;
            return;
        }

        // If Valid, Enter Loading State
        btnSubmitForm.disabled = true;
        const btnText = btnSubmitForm.querySelector(".btn-text");
        if (btnText) btnText.innerText = "Submitting...";
        if (formLoader) formLoader.classList.remove("hidden");

        const now = new Date();
        const formattedClaimDateTime = now.toLocaleDateString("en-IN", {
            day: "2-digit",
            month: "short",
            year: "numeric"
        }) + ", " + now.toLocaleTimeString("en-IN", {
            hour: "2-digit",
            minute: "2-digit",
            hour12: true
        });

        const nameVal = inputName.value.trim();
        const mobileValFinal = normalizedMobile || inputMobile.value.trim();
        const emailValFinal = emailVal !== "" ? emailVal : "Not Provided";

        // Submit the canonical claim fields to PostgreSQL.
        const claimPayload = {
            fullName: nameVal,
            mobileNumber: mobileValFinal,
            email: emailValFinal,
            branch: branchVal,
            offer: offerVal,
            offerId: sessionReward ? sessionReward.id : "",
            visitorId: visitorId || "",
            allocationToken: safeStorage.getItem(getRewardTokenStorageKey()) || "",
            claimDateTime: formattedClaimDateTime
        };

        // Primary API submission to PostgreSQL Backend
        fetchWithTimeout(BACKEND_API_URL, {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify(claimPayload)
        }, 15000)
        .then(async response => {
            const data = await response.json().catch(() => null);
            if (!response.ok) {
                throw createClaimRequestError(
                    data && data.message ? data.message : "Claim request failed.",
                    { code: data && data.error, status: response.status }
                );
            }
            return data;
        })
        .then(data => {
            if (data && data.success) {
                const effectiveOfferId = data.offerId || (sessionReward && sessionReward.id);
                if (effectiveOfferId && (!sessionReward || sessionReward.id !== effectiveOfferId)) {
                    const matched = REWARD_POOL.find(item => item.id === effectiveOfferId);
                    sessionReward = matched || {
                        id: effectiveOfferId,
                        label: data.offer || (sessionReward && sessionReward.label) || "",
                        coupon: null,
                        isWinner: true
                    };
                    applyRewardToDOM();
                }
                // Persist successfully claimed state & show success ticket screen
                setClaimedState(mobileValFinal, effectiveOfferId);
                showScreen(screenSuccess);
                triggerConfetti();
            } else if (data && data.error === "ALREADY_CLAIMED") {
                if (data.claim) {
                    handleDbClaimedOffer(data.claim, "You have already claimed an offer!", mobileValFinal);
                } else {
                    fetchClaimByMobile(mobileValFinal).catch(() => {
                        inputMobile.classList.add("invalid");
                        const errorMobile = document.getElementById("error-mobile");
                        if (errorMobile) {
                            errorMobile.innerText = "This mobile number has already claimed an offer!";
                            errorMobile.style.display = "block";
                        }
                        showTopPopup("You have already claimed an offer!");
                    });
                }
            } else {
                throw createClaimRequestError(
                    data && data.message ? data.message : "Submission unsuccessful.",
                    { code: data && data.error }
                );
            }
        })
        .catch(err => {
            console.error("Submission error:", err);
            if (err && err.code === "INVALID_MOBILE_NUMBER" && inputMobile) {
                inputMobile.classList.add("invalid");
            }
            showTopPopup(claimSubmissionMessage(err));
        })
        .finally(() => {
            delete btnSubmitForm.dataset.submitting;
            btnSubmitForm.disabled = false;
            if (btnText) btnText.innerText = dynamicBtnText;
            if (formLoader) formLoader.classList.add("hidden");
        });
    }

    customerForm.addEventListener("submit", handleFormSubmit);

    // ==========================================================================
    // 6. UTILITY / RESET / COPY BUTTON FUNCTIONS
    // ==========================================================================
    
    // Copy Coupon Code Action
    btnCopyCode.addEventListener("click", () => {
        const codeText = document.getElementById("success-coupon-code").innerText;
        
        const performCopyFeedback = () => {
            copyText.innerText = "Copied!";
            btnCopyCode.style.background = "#683292"; // Brand purple success tint
            
            setTimeout(() => {
                copyText.innerText = "Copy";
                btnCopyCode.style.background = ""; // Reset to default CSS style gradient
            }, 2000);
        };

        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(codeText)
                .then(performCopyFeedback)
                .catch(err => {
                    console.warn("Clipboard API blocked, using textarea fallback: ", err);
                    fallbackCopyToClipboard(codeText, performCopyFeedback);
                });
        } else {
            fallbackCopyToClipboard(codeText, performCopyFeedback);
        }
    });

    function fallbackCopyToClipboard(text, callback) {
        const textArea = document.createElement("textarea");
        textArea.value = text;
        textArea.style.position = "fixed"; // Avoid scrolling page
        textArea.style.left = "-9999px";
        textArea.style.top = "-9999px";
        document.body.appendChild(textArea);
        textArea.focus();
        textArea.select();
        
        try {
            const successful = document.execCommand('copy');
            if (successful) {
                callback();
            } else {
                console.error("Fallback copy command was unsuccessful");
            }
        } catch (err) {
            console.error("Fallback copy command threw: ", err);
        }
        
        document.body.removeChild(textArea);
    }

    // --- Top-Centre Popup Notification Helper ---
    let topPopupTimer = null;
    let topPopupHideTimer = null;

    function showTopPopup(message) {
        const container = document.getElementById("top-popup-container");
        if (!container) return;

        if (topPopupTimer) {
            clearTimeout(topPopupTimer);
            topPopupTimer = null;
        }
        if (topPopupHideTimer) {
            clearTimeout(topPopupHideTimer);
            topPopupHideTimer = null;
        }

        // Clear existing popups to prevent stacking
        container.replaceChildren();

        const popup = document.createElement("div");
        popup.className = "top-popup";
        popup.setAttribute("role", "status");

        const dot = document.createElement("span");
        dot.className = "top-popup-dot";
        dot.setAttribute("aria-hidden", "true");

        const msgEl = document.createElement("span");
        msgEl.className = "top-popup-message";
        msgEl.textContent = message;

        popup.appendChild(dot);
        popup.appendChild(msgEl);
        container.appendChild(popup);

        // Force reflow
        void popup.offsetWidth;

        popup.classList.add("show");

        topPopupTimer = setTimeout(() => {
            popup.classList.remove("show");
            topPopupHideTimer = setTimeout(() => {
                if (popup.parentNode === container) {
                    container.removeChild(popup);
                }
            }, 300);
        }, 3000);
    }

    // Helper to format raw DB offer text into clean HTML label if needed
    function formatDbOfferLabel(rawOffer) {
        if (!rawOffer) return "Exclusive Offer";
        let formatted = String(rawOffer).replace(/Rs\./g, "₹");
        return formatted;
    }

    // Helper to handle restoring and rendering DB-claimed offer details
    function handleDbClaimedOffer(claimData, successToastMsg, fallbackMobile) {
        if (!claimData || !claimData.offer) return false;

        const dbOfferLabel = formatDbOfferLabel(claimData.offer);
        const claimOfferId = claimData.offerId || "claimed_db";
        const poolOffer = REWARD_POOL.find(item => item.id === claimOfferId);
        sessionReward = {
            id: claimOfferId,
            label: dbOfferLabel,
            terms: poolOffer && poolOffer.terms ? poolOffer.terms : "",
            coupon: null,
            isWinner: true
        };

        // Determine claim timestamp from DB claimDateTime or created_at
        let claimTimestamp = Date.now();
        if (claimData.claimDateTime) {
            const parsedDate = new Date(claimData.claimDateTime);
            if (!isNaN(parsedDate.getTime())) {
                claimTimestamp = parsedDate.getTime();
            }
        }
        
        // Persist claimed state to local storage so ticket remains visible
        const resolvedMobile = claimData.mobileNumber || fallbackMobile || safeStorage.getItem("diya_claimed_mobile");
        if (resolvedMobile) {
            safeStorage.setItem("diya_claimed_mobile", String(resolvedMobile).trim());
        }
        if (claimOfferId !== "claimed_db" && resolvedMobile) {
            const claimKey = window.DiyaClaimState.offerClaimedKey(resolvedMobile, claimOfferId);
            const claimAtKey = window.DiyaClaimState.offerClaimedAtKey(resolvedMobile, claimOfferId);
            if (claimKey && claimAtKey) {
                safeStorage.setItem(claimKey, "true");
                safeStorage.setItem(claimAtKey, claimTimestamp.toString());
            }
        }

        // Apply reward label to DOM elements and show success ticket
        applyRewardToDOM();
        showScreen(screenSuccess);

        if (successToastMsg) {
            showTopPopup(successToastMsg);
        }
        return true;
    }

    // Function to fetch claim from DB by mobile number
    function fetchClaimByMobile(mobileNumber) {
        const cleanMobile = String(mobileNumber).trim();
        const url = `${BACKEND_API_URL}?mobileNumber=${encodeURIComponent(cleanMobile)}`;

        return fetchWithTimeout(url, { method: "GET" }, 15000)
            .then(async res => {
                const data = await res.json().catch(() => null);
                if (!res.ok) {
                    throw createClaimRequestError(
                        data && data.message ? data.message : "Failed to fetch claim status.",
                        { code: data && data.error, status: res.status }
                    );
                }
                return data;
            })
            .then(data => {
                if (data && data.success) return window.DiyaClaimState.claimsFromResponse(data);
                throw createClaimRequestError(
                    data && data.error ? data.error : "Failed to fetch claim status.",
                    { code: data && data.error }
                );
            });
    }

    const lookupClaimResults = document.getElementById("lookup-claim-results");

    function formatClaimTimestamp(raw) {
        if (!raw) return "";
        const d = new Date(raw);
        if (Number.isNaN(d.getTime())) return String(raw);
        return `${d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })} · ${d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true })}`;
    }

    function showClaimedTickets(claims, containers, activateFirst, fallbackMobile) {
        containers.forEach(container => {
            if (!container) return;
            container.replaceChildren();
            if (claims.length < 2) return;

            const heading = document.createElement("p");
            heading.className = "claimed-ticket-heading";
            heading.textContent = `Your Claimed Tickets (${claims.length})`;
            container.appendChild(heading);

            claims.forEach((claim, index) => {
                const button = document.createElement("button");
                button.type = "button";
                button.className = "claimed-ticket-option";
                if ((activateFirst && index === 0) || (sessionReward && claim.offerId === sessionReward.id)) {
                    button.classList.add("is-active");
                }

                const titleEl = document.createElement("span");
                titleEl.className = "claimed-ticket-title";
                titleEl.textContent = formatDbOfferLabel(claim.offer);

                const metaEl = document.createElement("span");
                metaEl.className = "claimed-ticket-meta";

                const badgeEl = document.createElement("span");
                badgeEl.className = "claimed-ticket-badge";
                badgeEl.textContent = `Ticket ${index + 1}`;
                metaEl.appendChild(badgeEl);

                const details = [claim.branch, formatClaimTimestamp(claim.claimDateTime)].filter(Boolean).join(" · ");
                if (details) {
                    const detailsEl = document.createElement("span");
                    detailsEl.className = "claimed-ticket-details";
                    detailsEl.textContent = details;
                    metaEl.appendChild(detailsEl);
                }

                button.appendChild(titleEl);
                button.appendChild(metaEl);

                button.addEventListener("click", () => {
                    handleDbClaimedOffer(claim, undefined, fallbackMobile);
                    containers.forEach(c => {
                        if (!c) return;
                        c.querySelectorAll(".claimed-ticket-option").forEach((el, idx) => {
                            el.classList.toggle("is-active", idx === index);
                        });
                    });
                    if (modalLookup) modalLookup.classList.add("hidden");
                });
                container.appendChild(button);
            });
        });

        if (activateFirst && claims.length) {
            handleDbClaimedOffer(claims[0], undefined, fallbackMobile);
        }
    }

    // --- Claimed Offer Lookup Modal Handlers ---
    const modalLookup = document.getElementById("modal-claim-lookup");
    const btnCloseLookup = document.getElementById("btn-close-lookup");
    const formLookupClaim = document.getElementById("form-lookup-claim");
    const inputLookupMobile = document.getElementById("input-lookup-mobile");
    const btnSubmitLookup = document.getElementById("btn-submit-lookup");
    const lookupLoader = document.getElementById("lookup-loader");
    const checkClaimedBtns = document.querySelectorAll(".btn-check-claimed-link");

    checkClaimedBtns.forEach(btn => {
        btn.addEventListener("click", () => {
            if (modalLookup) {
                modalLookup.classList.remove("hidden");
                if (lookupClaimResults) lookupClaimResults.replaceChildren();
                if (inputLookupMobile) {
                    inputLookupMobile.value = "";
                    inputLookupMobile.classList.remove("invalid");
                    inputLookupMobile.focus();
                }
            }
        });
    });

    if (btnCloseLookup) {
        btnCloseLookup.addEventListener("click", () => {
            if (modalLookup) modalLookup.classList.add("hidden");
        });
    }

    if (modalLookup) {
        modalLookup.addEventListener("click", (e) => {
            if (e.target === modalLookup) {
                modalLookup.classList.add("hidden");
            }
        });
    }

    if (formLookupClaim) {
        formLookupClaim.addEventListener("submit", (e) => {
            e.preventDefault();
            const mobileVal = inputLookupMobile ? inputLookupMobile.value.trim() : "";
            const normalizedLookupMobile = window.DiyaClaimState && window.DiyaClaimState.normalizeMobileNumber(mobileVal);
            if (!normalizedLookupMobile) {
                if (inputLookupMobile) inputLookupMobile.classList.add("invalid");
                return;
            }
            if (inputLookupMobile) inputLookupMobile.classList.remove("invalid");

            if (btnSubmitLookup) btnSubmitLookup.disabled = true;
            if (lookupLoader) lookupLoader.classList.remove("hidden");

            fetchClaimByMobile(normalizedLookupMobile)
                .then(claims => {
                    if (!claims.length) {
                        showTopPopup("No claimed offer found for this mobile number.");
                        return;
                    }
                    showClaimedTickets(claims, [lookupClaimResults], claims.length === 1, normalizedLookupMobile);
                    if (claims.length === 1 && modalLookup) modalLookup.classList.add("hidden");
                })
                .catch(err => {
                    console.error("[Lookup Error]", err);
                    if (err && (err.name === "AbortError" || err instanceof TypeError || err.status >= 500)) {
                        showTopPopup(claimSubmissionMessage(err));
                    } else {
                        showTopPopup("No active claimed offer found for this number.");
                    }
                })
                .finally(() => {
                    if (btnSubmitLookup) btnSubmitLookup.disabled = false;
                    if (lookupLoader) lookupLoader.classList.add("hidden");
                });
        });
    }

    if (btnClaimOffer) {
        btnClaimOffer.addEventListener("click", () => {
            showScreen(screenForm);
        });
    }

    // Instagram Follow Button Listener
    if (btnInstagramFollow) {
        btnInstagramFollow.addEventListener("click", () => {
            isInstagramClicked = true;
            
            // Enable the submit button
            if (btnSubmitForm) {
                btnSubmitForm.disabled = false;
                btnSubmitForm.classList.remove("btn-locked");
            }
            
            // Hide initial state and show success welcome state
            if (instagramInitialState) {
                instagramInitialState.classList.add("hidden");
            }
            if (instagramSuccessState) {
                instagramSuccessState.classList.remove("hidden");
            }
        });
    }

    // Back Navigation button listeners
    if (btnBackToScratch) {
        btnBackToScratch.addEventListener("click", () => {
            showScreen(screenScratch);
        });
    }

    if (btnBackToInstagram) {
        btnBackToInstagram.addEventListener("click", () => {
            showScreen(screenScratch);
        });
    }

    if (btnScratchContinue) {
        btnScratchContinue.addEventListener("click", () => {
            showScreen(screenForm);
        });
    }

    // Reset Campaign Flow
    if (btnRestart) {
        if (DEV_MODE) {
            btnRestart.classList.remove("hidden");
        }

        btnRestart.addEventListener("click", () => {
            if (DEV_MODE) {
                clearLocalState();
                window.location.reload();
                return;
            }

            // Reset forms & styles
            if (customerForm) customerForm.reset();
            [inputName, inputMobile, inputEmail, inputBranch].forEach(input => {
                if (input) input.classList.remove("invalid");
            });
            if (branchSelectTrigger) branchSelectTrigger.classList.remove("invalid");
            if (branchSelectValue) branchSelectValue.textContent = "Select a branch";
            closeBranchOptions();

            // Reset Instagram Follow state
            isInstagramClicked = false;
            if (btnSubmitForm) {
                btnSubmitForm.disabled = true;
                btnSubmitForm.classList.add("btn-locked");
            }
            if (instagramInitialState) {
                instagramInitialState.classList.remove("hidden");
            }
            if (instagramSuccessState) {
                instagramSuccessState.classList.add("hidden");
            }
            if (instagramStatusText) {
                instagramStatusText.innerText = "Instagram step required *";
                instagramStatusText.classList.remove("verified");
            }

            // Go back to scratch card screen directly
            showScreen(screenScratch);
            initScratchCanvas();
        });
    }

    // ==========================================================================
    // 6. INITIALIZE CAMPAIGN APP
    // ==========================================================================
    // Step 1: Initialize persistent session reward from backend (restores if exists, else allocates once)
    await initializeReward();
    // Step 2: Write that reward into all DOM display elements before any interaction
    applyRewardToDOM();
    
    // Step 3: Determine correct start screen based on claimed status & sync DB claim
    const savedClaimedMobile = safeStorage.getItem("diya_claimed_mobile");

    if (isClaimedState()) {
        console.log("[Diya] Visitor has already claimed their reward. Verifying with DB.");
        let restoredFromDb = false;

        if (savedClaimedMobile) {
            try {
                const claims = await fetchClaimByMobile(savedClaimedMobile);
                if (claims.length === 0) {
                    // Database was reset or claim no longer exists: make visitor eligible again.
                    const claimKey = getClaimedStorageKey(sessionReward && sessionReward.id, savedClaimedMobile);
                    const claimAtKey = getClaimedAtStorageKey(sessionReward && sessionReward.id, savedClaimedMobile);
                    if (claimKey) safeStorage.removeItem(claimKey);
                    if (claimAtKey) safeStorage.removeItem(claimAtKey);
                    safeStorage.removeItem("diya_claimed_mobile");
                    safeStorage.removeItem(getRevealedStorageKey());
                    safeStorage.removeItem(getRewardStorageKey());
                    safeStorage.removeItem(getRewardLabelStorageKey());
                    safeStorage.removeItem(getRewardTokenStorageKey());
                    sessionReward = null;
                    await initializeReward();
                    applyRewardToDOM();
                    showScreen(screenScratch);
                    initScratchCanvas();
                } else {
                    const currentClaim = claims.find(claim => sessionReward && claim.offerId === sessionReward.id) || claims[0];
                    handleDbClaimedOffer(currentClaim, undefined, savedClaimedMobile);
                    restoredFromDb = true;
                }
            } catch (err) {
                console.warn("[Diya] Failed to sync claim from DB, displaying local state:", err);
                showScreen(screenSuccess);
                restoredFromDb = true;
            }
        } else {
            showScreen(screenSuccess);
            restoredFromDb = true;
        }

        if (restoredFromDb) {
            console.log("[Diya] Displaying claimed Success screen.");
        }
    } else {
        // Initialize the scratch canvas normally for new visitors
        initScratchCanvas();
    }

    // Step 3.5: Run form button eligibility check based on restore state
    const isEligible = isRevealed && sessionReward && sessionReward.isWinner;
    if (isEligible) {
        if (btnSubmitForm) {
            btnSubmitForm.disabled = false;
            btnSubmitForm.classList.remove("btn-locked");
        }
    } else {
        if (btnSubmitForm) {
            btnSubmitForm.disabled = true;
            btnSubmitForm.classList.add("btn-locked");
        }
    }

    // Step 4: Remove loading state and show the correct UI
    const initLoader = document.getElementById("init-loader");
    if (initLoader) {
        initLoader.style.transition = "opacity 0.4s ease";
        initLoader.style.opacity = "0";
        setTimeout(() => {
            if (initLoader.parentNode) {
                initLoader.parentNode.removeChild(initLoader);
            }
        }, 400);
    }
});
