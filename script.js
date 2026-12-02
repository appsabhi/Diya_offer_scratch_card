/* ==========================================================================
   DIYA GOLD & DIAMONDS - SCRATCH CARD CAMPAIGN - CLIENT LOGIC
   ========================================================================== */

// --- CONFIGURATION SECTION ---
const BACKEND_API_URL = (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost')
    ? "http://127.0.0.1:5000/api/claims"
    : "/api/claims";
// ==========================================================================
// REWARD POOL CONFIGURATION
//
// TODO(DIYA OFFERS): enter the final Diya Gold & Diamonds offers here.
// Every entry MUST also exist, with the same id and label text, in:
//   - REWARD_POOL in diwali.js
//   - DIYA_OFFERS in shared/offer-catalog.js (the server-side allow-list)
// test/offer-pool-consistency.test.js fails if these lists drift apart.
//
// Each entry has:
//   id         — Stable, never-reused offer ID (stored with every claim)
//   label      — Display text shown in the scratch reveal and all UI elements (<br> allowed)
//   coupon     — Coupon code string, or null. (Coupon display is currently switched off
//                via SHOW_COUPON_CODE in applyRewardToDOM.)
//   isWinner   — true if this is a real prize; false for "Better Luck" outcomes
//   terms      — Optional short terms line shown under the scratch card and on the ticket
//
// Assignment behaviour (unchanged from the original campaign): each visitor is
// given one entry at random, with equal probability, and keeps it on return visits.
//
// While this list is empty the page shows an "offers coming soon" state and
// scratching is disabled. No placeholder offers are active.
// ==========================================================================
// ---- DEMO LABEL SWITCH ----
// The offers below are TEMPORARY DEMO OFFERS, not approved promotions.
// SHOW_DEMO_LABELS = false hides the visible DEMO banner/chips and the demo terms
// line for design review only. Demo detection itself stays active (body[data-demo-offer],
// console warning, demo_ offer ids in the database).
// BEFORE ANY PUBLIC LAUNCH: replace the demo offers with approved ones, or set this to true.
const SHOW_DEMO_LABELS = false;

const REWARD_POOL = [
    // TEMPORARY DEMO OFFERS: not approved live promotions. `demo: true` (and the
    // "demo_" id prefix) marks them as demo; see SHOW_DEMO_LABELS above.
    // Replace with the approved Diya offers before going live.
    { id: "demo_gold_shopping_5pct_v1",        label: `Gold Shopping Special <br> 5% OFF`,  coupon: null, isWinner: true, demo: true, terms: "Demo offer only. Not valid for actual redemption." },
    { id: "demo_diamond_celebration_10pct_v1", label: `Diamond Celebration <br> 10% OFF`,   coupon: null, isWinner: true, demo: true, terms: "Demo offer only. Not valid for actual redemption." },
    { id: "demo_diya_exclusive_15pct_v1",      label: `Diya Exclusive Reward <br> 15% OFF`, coupon: null, isWinner: true, demo: true, terms: "Demo offer only. Not valid for actual redemption." },
];

// Holds the ONE reward assigned for this session. Set once on page load.
let sessionReward = null;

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
 * Checks whether 10 days have passed since the visitor claimed their offer.
 */
function isOfferExpired() {
    try {
        const claimedAtKey = getClaimedAtStorageKey();
        if (!claimedAtKey) return false;
        const claimedAtStr = safeStorage.getItem(claimedAtKey);
        if (!claimedAtStr) return false;
        const claimedAt = Number(claimedAtStr);
        if (isNaN(claimedAt) || claimedAt <= 0) return false;
        return (Date.now() - claimedAt) >= TEN_DAYS_MS;
    } catch (e) {
        console.warn("[Diya] Error checking offer expiration:", e);
        return false;
    }
}

/**
 * Updates the Success screen UI elements based on the 10-day validity status.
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
              
                This offer was valid for 10 days and has now expired.`;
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
            ticketValidityPhrase.innerText = "GRAB YOUR OFFER - VALID ONLY FOR 10 DAYS!";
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
function initializeReward() {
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

    // 2. Resolve existing reward or pick a new one for this visitor
    try {
        const savedRewardId = safeStorage.getItem(getRewardStorageKey());
        const savedRewardLabel = safeStorage.getItem(getRewardLabelStorageKey());
        const savedRewardCoupon = safeStorage.getItem(getRewardCouponStorageKey());

        if (savedRewardId) {
            // A. If user has ALREADY claimed their reward, preserve what they claimed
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
                // B. Unclaimed visitor: strictly validate against active REWARD_POOL
                const foundReward = REWARD_POOL.find(item => item.id === savedRewardId);
                if (foundReward) {
                    sessionReward = foundReward;
                    console.log("[Diya] Restored active reward for visitor:", sessionReward.label);
                    return;
                } else {
                    // Previously assigned reward is no longer active in REWARD_POOL.
                    // Clear previous scratch reveal state so visitor gets a fresh card with an active offer.
                    safeStorage.removeItem(getRevealedStorageKey());
                    console.log("[Diya] Saved reward was retired from pool. Re-assigning an active offer.");
                }
            }
        }
    } catch (e) {
        console.warn("[Diya] Error accessing storage for saved reward:", e);
    }

    // No offers configured yet: leave sessionReward empty so the page shows the
    // "offers coming soon" state instead of assigning anything.
    if (REWARD_POOL.length === 0) {
        sessionReward = null;
        console.warn("[Diya] REWARD_POOL is empty. Add the approved Diya offers in script.js (see TODO(DIYA OFFERS)).");
        return;
    }

    // Select a random reward from REWARD_POOL if none saved
    const idx = Math.floor(Math.random() * REWARD_POOL.length);
    sessionReward = REWARD_POOL[idx];

    try {
        safeStorage.setItem(getRewardStorageKey(), sessionReward.id);
        safeStorage.setItem(getRewardLabelStorageKey(), sessionReward.label);
        if (sessionReward.coupon) {
            safeStorage.setItem(getRewardCouponStorageKey(), sessionReward.coupon);
        }
        console.log("[Diya] Assigned NEW reward for visitor:", sessionReward.label);
    } catch (e) {
        console.warn("[Diya] Error saving reward to storage:", e);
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
    if (!r) return; // No offers configured yet (see REWARD_POOL TODO)

    // ---- Demo identification (always active) ----
    // Temporary demo offers are flagged `demo: true`, or recognised by a "demo_" offer id
    // when restored from the database.
    const isDemoOffer = Boolean(r.demo || /^demo_/.test(String(r.id || "")));
    const showDemoLabels = isDemoOffer && SHOW_DEMO_LABELS;
    document.body.dataset.demoOffer = isDemoOffer ? "true" : "false";
    if (isDemoOffer) {
        console.warn("[Diya] DEMO offer active (" + r.id + "): not an approved promotion. Visible DEMO labels are " +
            (SHOW_DEMO_LABELS ? "on" : "hidden (SHOW_DEMO_LABELS = false)") + ". Do not launch publicly with demo offers.");
    }

    // ---- Offer terms lines (scratch card + success ticket) ----
    // Shown only when the offer defines `terms`. Demo-offer terms follow SHOW_DEMO_LABELS.
    const showTerms = Boolean(r.terms) && (!isDemoOffer || showDemoLabels);
    document.querySelectorAll(".offer-terms-line").forEach(el => {
        el.textContent = showTerms ? r.terms : "";
        el.hidden = !showTerms;
    });

    // ---- DEMO label (banner + chips) ----
    document.querySelectorAll(".demo-offer-flag").forEach(el => {
        el.hidden = !showDemoLabels;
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

document.addEventListener("DOMContentLoaded", () => {
    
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

        // Ensure proper resolutions for retina / high-DPI screens
        const size = 300; 
        canvas.width = size;
        canvas.height = size;

        // Draw Cover Layer
        drawScratchCover();

        // Web fonts may finish loading after the first paint. Redraw the cover once
        // they are ready, but only if the visitor has not started scratching.
        if (document.fonts && document.fonts.ready) {
            document.fonts.ready.then(() => {
                if (!hasScratched && !isRevealed) drawScratchCover();
            });
        }
    }

    /**
     * Shown while REWARD_POOL is empty: the cover is drawn, scratching is locked
     * and the progress line explains that offers are on the way.
     */
    function showOffersComingSoonState() {
        isRevealed = false;
        canvas.width = 300;
        canvas.height = 300;
        drawScratchCover();
        canvas.style.pointerEvents = "none";
        canvas.style.cursor = "default";
        if (congratsOverlay) {
            congratsOverlay.classList.add("hidden");
            congratsOverlay.classList.remove("show");
        }
        if (scratchProgressArea) scratchProgressArea.classList.remove("hidden");
        if (progressBarFill) progressBarFill.style.width = "0%";
        if (scratchProgressText) scratchProgressText.innerText = "Exciting offers are coming soon. Please check back shortly.";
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
        ctx.font = "600 18px 'REM', 'Lato', Arial, sans-serif";
        ctx.fillText("SCRATCH TO REVEAL", centerX, centerY + 34);

        if ("letterSpacing" in ctx) ctx.letterSpacing = "1.5px";
        ctx.fillStyle = "#eac696";
        ctx.font = "700 10px 'REM', 'Lato', Arial, sans-serif";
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

    // Attach Scratch Canvas Event Listeners cleanly with touch/pointer interruption handling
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

    if (window.PointerEvent) {
        canvas.addEventListener("pointerdown", (e) => {
            if (e.pointerType === "touch" && e.cancelable) e.preventDefault();
            startScratching(e);
        });
        canvas.addEventListener("pointermove", scratch);
        window.addEventListener("pointerup", stopScratching);
        window.addEventListener("pointercancel", stopScratching);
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

    function handleFormSubmit(e) {
        e.preventDefault();
        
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

        // Validate Mobile Number (Exactly 10 digits)
        const mobileVal = inputMobile.value.trim();
        if (mobileVal.length !== 10 || !/^\d{10}$/.test(mobileVal)) {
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
        const mobileValFinal = inputMobile.value.trim();
        const emailValFinal = emailVal !== "" ? emailVal : "Not Provided";

        // Submit the canonical claim fields to PostgreSQL.
        const claimPayload = {
            fullName: nameVal,
            mobileNumber: mobileValFinal,
            email: emailValFinal,
            offer: offerVal,
            offerId: sessionReward ? sessionReward.id : "",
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
        .then(response => {
            if (!response.ok) {
                throw new Error("HTTP error " + response.status);
            }
            return response.json();
        })
        .then(data => {
            if (data && data.success) {
                // Persist successfully claimed state & show success ticket screen
                setClaimedState(mobileValFinal, sessionReward && sessionReward.id);
                showScreen(screenSuccess);
                triggerConfetti();
            } else if (data && data.error === "ALREADY_CLAIMED") {
                if (data.claim) {
                    handleDbClaimedOffer(data.claim, "Welcome back! Displaying your claimed offer from DB.");
                } else {
                    fetchClaimByMobile(mobileValFinal).catch(() => {
                        inputMobile.classList.add("invalid");
                        const errorMobile = document.getElementById("error-mobile");
                        if (errorMobile) {
                            errorMobile.innerText = "This mobile number has already claimed an offer!";
                            errorMobile.style.display = "block";
                        }
                        showToast("This mobile number has already claimed an offer!");
                    });
                }
            } else {
                throw new Error(data && data.error ? data.error : "Submission unsuccessful");
            }
        })
        .catch(err => {
            console.error("Submission error:", err);
            // Display error toast warning using our custom toast utility
            showToast("Failed to save details. Please check your connection and try again.");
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

    // --- Toast Notification Helper ---
    function showToast(message) {
        const container = document.getElementById("toast-container");
        if (!container) return;

        // Clear existing toasts to prevent stacking
        container.innerHTML = "";

        const toast = document.createElement("div");
        toast.className = "toast";
        toast.innerHTML = `
            <span class="toast-icon">⚠️</span>
            <span class="toast-message">${message}</span>
        `;
        
        container.appendChild(toast);
        
        // Force reflow
        void toast.offsetWidth;
        
        toast.classList.add("show");
        
        setTimeout(() => {
            toast.classList.remove("show");
            setTimeout(() => {
                if (toast.parentNode === container) {
                    container.removeChild(toast);
                }
            }, 350);
        }, 3000);
    }

    // Helper to format raw DB offer text into clean HTML label if needed
    function formatDbOfferLabel(rawOffer) {
        if (!rawOffer) return "Exclusive Offer";
        let formatted = String(rawOffer).replace(/Rs\./g, "₹");
        return formatted;
    }

    // Helper to handle restoring and rendering DB-claimed offer details
    function handleDbClaimedOffer(claimData, successToastMsg) {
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
        if (claimData.mobileNumber) {
            safeStorage.setItem("diya_claimed_mobile", String(claimData.mobileNumber).trim());
        }
        if (claimOfferId !== "claimed_db") {
            const claimKey = window.DiyaClaimState.offerClaimedKey(claimData.mobileNumber, claimOfferId);
            const claimAtKey = window.DiyaClaimState.offerClaimedAtKey(claimData.mobileNumber, claimOfferId);
            if (claimKey && claimAtKey) {
                safeStorage.setItem(claimKey, "true");
                safeStorage.setItem(claimAtKey, claimTimestamp.toString());
            }
        }

        // Apply reward label to DOM elements and show success ticket
        applyRewardToDOM();
        showScreen(screenSuccess);

        if (successToastMsg) {
            showToast(successToastMsg);
        }
        return true;
    }

    // Function to fetch claim from DB by mobile number
    function fetchClaimByMobile(mobileNumber) {
        const cleanMobile = String(mobileNumber).trim();
        const url = `${BACKEND_API_URL}?mobileNumber=${encodeURIComponent(cleanMobile)}`;

        return fetchWithTimeout(url, { method: "GET" }, 15000)
            .then(res => res.json())
            .then(data => {
                if (data && data.success) return window.DiyaClaimState.claimsFromResponse(data);
                throw new Error(data && data.error ? data.error : "Failed to fetch claim status.");
            });
    }

    const claimedTicketList = document.getElementById("claimed-ticket-list");
    const lookupClaimResults = document.getElementById("lookup-claim-results");

    function showClaimedTickets(claims, containers, activateFirst) {
        containers.forEach(container => {
            if (!container) return;
            container.replaceChildren();
            if (claims.length < 2) return;

            claims.forEach((claim, index) => {
                const button = document.createElement("button");
                button.type = "button";
                button.className = "claimed-ticket-option";
                const claimDate = claim.claimDateTime ? ` — ${String(claim.claimDateTime)}` : "";
                button.textContent = `${formatDbOfferLabel(claim.offer)} — Ticket ${index + 1}${claimDate}`;
                button.addEventListener("click", () => {
                    handleDbClaimedOffer(claim);
                    if (modalLookup) modalLookup.classList.add("hidden");
                });
                container.appendChild(button);
            });
        });

        if (activateFirst && claims.length) {
            handleDbClaimedOffer(claims[0]);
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
            if (mobileVal.length !== 10 || !/^\d{10}$/.test(mobileVal)) {
                if (inputLookupMobile) inputLookupMobile.classList.add("invalid");
                return;
            }

            if (btnSubmitLookup) btnSubmitLookup.disabled = true;
            if (lookupLoader) lookupLoader.classList.remove("hidden");

            fetchClaimByMobile(mobileVal)
                .then(claims => {
                    if (!claims.length) {
                        showToast("No claimed offer found for this mobile number.");
                        return;
                    }
                    showClaimedTickets(claims, [lookupClaimResults, claimedTicketList], claims.length === 1);
                    if (claims.length === 1 && modalLookup) modalLookup.classList.add("hidden");
                })
                .catch(err => {
                    console.error("[Lookup Error]", err);
                    showToast("No active claimed offer found for this number.");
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
            [inputName, inputMobile, inputEmail].forEach(input => {
                if (input) input.classList.remove("invalid");
            });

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
    // Step 1: Initialize persistent session reward (restores if exists, else generates once)
    initializeReward();
    // Step 2: Write that reward into all DOM display elements before any interaction
    applyRewardToDOM();
    
    // Step 3: Determine correct start screen based on claimed status & sync DB claim
    const savedClaimedMobile = safeStorage.getItem("diya_claimed_mobile");

    if (isClaimedState()) {
        console.log("[Diya] Visitor has already claimed their reward. Displaying Success screen directly.");
        showScreen(screenSuccess);

        if (savedClaimedMobile) {
            fetchClaimByMobile(savedClaimedMobile).then(claims => {
                showClaimedTickets(claims, [claimedTicketList], false);
                const currentClaim = claims.find(claim => claim.offerId === sessionReward.id);
                if (currentClaim) handleDbClaimedOffer(currentClaim);
            }).catch(err => {
                console.warn("[Diya] Failed to sync claim from DB, displaying local state:", err);
            });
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
