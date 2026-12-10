"use strict";

const crypto = require("crypto");
const { normalizeIndianMobileNumber } = require("../shared/mobile-number");
const { isCampaignExpired } = require("../shared/claim-state");
const defaultOfferCatalog = require("../shared/offer-catalog");
const { STANDARD_PRIZE_LIMIT } = defaultOfferCatalog;

const ALLOCATION_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const VISITOR_ID_PATTERN = /^[A-Za-z0-9_-]{4,64}$/;

const BRANCHES = new Set([
    "PERAMBRA",
    "MUKKAM",
    "THAMARASSERY",
    "IRITTY",
    "BALUSSERY",
    "MEPAYYUR"
]);

const CLAIM_COLUMNS = `
    id, full_name, mobile_number, normalized_mobile_number, email,
    branch, offer, offer_id, claim_date_time, created_at
`;

function toClaim(row) {
    return {
        id: row.id,
        branch: row.branch,
        offer: row.offer,
        offerId: row.offer_id,
        claimDateTime: row.claim_date_time || row.created_at
    };
}

function sendDuplicate(res, row) {
    return res.status(200).json({
        success: false,
        error: "ALREADY_CLAIMED",
        claim: toClaim(row)
    });
}

function resolveAllocationSecret(explicitSecret) {
    if (explicitSecret) return String(explicitSecret);
    if (process.env.ALLOCATION_SECRET && process.env.ALLOCATION_SECRET.trim().length > 0) {
        return process.env.ALLOCATION_SECRET.trim();
    }
    if (process.env.NODE_ENV === "production") {
        throw new Error("ALLOCATION_SECRET environment variable is required in production.");
    }
    return "diya-local-dev-allocation-secret";
}

function signAllocationToken(visitorId, offerId, secret, nowMs = Date.now()) {
    const payload = Buffer.from(JSON.stringify({ v: visitorId, o: offerId, iat: nowMs }), "utf8").toString("base64url");
    const sig = crypto.createHmac("sha256", secret).update(payload).digest("base64url");
    return `${payload}.${sig}`;
}

function verifyAllocationToken(token, visitorId, secret, nowMs = Date.now()) {
    if (typeof token !== "string" || !VISITOR_ID_PATTERN.test(String(visitorId || ""))) {
        return null;
    }
    const parts = token.split(".");
    if (parts.length !== 2) return null;
    const [payloadB64, sigB64] = parts;
    if (!payloadB64 || !sigB64) return null;

    const expectedSig = crypto.createHmac("sha256", secret).update(payloadB64).digest("base64url");
    const actualBuf = Buffer.from(sigB64, "utf8");
    const expectedBuf = Buffer.from(expectedSig, "utf8");
    if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
        return null;
    }

    let parsed;
    try {
        parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
    } catch {
        return null;
    }
    if (!parsed || parsed.v !== visitorId || typeof parsed.o !== "string" || typeof parsed.iat !== "number") {
        return null;
    }
    if (nowMs - parsed.iat > ALLOCATION_TOKEN_TTL_MS || parsed.iat > nowMs + 60 * 1000) {
        return null;
    }
    return parsed;
}

function createClaimHandlers(pool, { catalog = defaultOfferCatalog, allocationSecret, now = Date.now } = {}) {
const {
    getOfferById,
    resolveClaimableOffer,
    allocateOfferForCount,
    resolveOfferForClaimCount,
    isMilestoneClaimNumber,
    postLimitOffer
} = catalog;
    const visitorAllocations = new Map();
    const secret = resolveAllocationSecret(allocationSecret);
    const getNowMs = typeof now === "function" ? now : Date.now;

    async function getActiveClaimCount(queryFn) {
        const countResult = await queryFn(
            `SELECT COUNT(*)::int AS total
             FROM public.claims
             WHERE offer_id NOT LIKE 'demo_%'`
        );
        const row = countResult.rows && countResult.rows[0];
        return row ? Number(row.total) || 0 : 0;
    }

    function parseCookieVisitorId(req) {
        const cookieHeader = req && req.headers && req.headers.cookie;
        if (typeof cookieHeader !== "string") return "";
        const match = cookieHeader.match(/(?:^|;\s*)diya_vid=([^;]+)/);
        if (!match) return "";
        const val = decodeURIComponent(match[1]).trim();
        return VISITOR_ID_PATTERN.test(val) ? val : "";
    }

    function setVisitorCookie(req, res, visitorKey) {
        if (!res || typeof res.setHeader !== "function") return;
        const isHttps = Boolean((req && req.secure) || (req && req.headers && req.headers["x-forwarded-proto"] === "https"));
        const parts = [
            `diya_vid=${encodeURIComponent(visitorKey)}`,
            "Path=/",
            "Max-Age=2592000",
            "HttpOnly",
            "SameSite=Lax"
        ];
        if (isHttps) parts.push("Secure");
        res.setHeader("Set-Cookie", parts.join("; "));
    }

    async function persistVisitorAllocation(visitorKey, candidateOffer) {
        try {
            const existing = await pool.query(
                `SELECT offer_id FROM public.visitor_allocations WHERE visitor_id = $1 LIMIT 1`,
                [visitorKey]
            );
            if (existing.rows && existing.rows.length > 0) {
                const stored = getOfferById(existing.rows[0].offer_id);
                if (stored && stored.claimable) return stored;
            }

            await pool.query(
                `INSERT INTO public.visitor_allocations (visitor_id, offer_id)
                 VALUES ($1, $2)
                 ON CONFLICT (visitor_id) DO NOTHING`,
                [visitorKey, candidateOffer.id]
            );

            const afterInsert = await pool.query(
                `SELECT offer_id FROM public.visitor_allocations WHERE visitor_id = $1 LIMIT 1`,
                [visitorKey]
            );
            if (afterInsert.rows && afterInsert.rows.length > 0) {
                const stored = getOfferById(afterInsert.rows[0].offer_id);
                if (stored && stored.claimable) return stored;
            }
        } catch (err) {
            // 42P01 = public.visitor_allocations migration not yet applied; fall back gracefully.
            if (err && err.code !== "42P01") {
                console.warn("[Visitor Allocation DB Fallback]", err.code || err.message);
            }
        }
        return null;
    }

    async function allocatePrize(req, res) {
        try {
            const rawVisitorId = (req && req.body && req.body.visitorId)
                || (req && req.query && req.query.visitorId)
                || parseCookieVisitorId(req);
            const visitorKey = typeof rawVisitorId === "string" ? rawVisitorId.trim() : "";
            if (!VISITOR_ID_PATTERN.test(visitorKey)) {
                return res.status(400).json({
                    success: false,
                    error: "INVALID_VISITOR_ID"
                });
            }

            setVisitorCookie(req, res, visitorKey);

            const claimedCount = await getActiveClaimCount((sql, params) => pool.query(sql, params));
            const nextClaimNumber = claimedCount + 1;
            const isMilestone = typeof isMilestoneClaimNumber === "function"
                ? isMilestoneClaimNumber(nextClaimNumber)
                : (nextClaimNumber > 0 && nextClaimNumber % STANDARD_PRIZE_LIMIT === 0);

            if (isMilestone && postLimitOffer) {
                return res.status(200).json({
                    success: true,
                    offer: {
                        id: postLimitOffer.id,
                        label: postLimitOffer.label,
                        isWinner: true
                    },
                    allocationToken: signAllocationToken(visitorKey, postLimitOffer.id, secret)
                });
            }

            const existingToken = (req && req.body && req.body.allocationToken) || (req && req.query && req.query.allocationToken);
            const verifiedExisting = verifyAllocationToken(existingToken, visitorKey, secret);
            if (verifiedExisting) {
                const tokenOffer = getOfferById(verifiedExisting.o);
                if (tokenOffer && tokenOffer.claimable && (!postLimitOffer || tokenOffer.id !== postLimitOffer.id)) {
                    return res.status(200).json({
                        success: true,
                        offer: {
                            id: tokenOffer.id,
                            label: tokenOffer.label,
                            isWinner: true
                        },
                        allocationToken: existingToken
                    });
                }
            }

            if (visitorAllocations.has(visitorKey)) {
                const existingOffer = visitorAllocations.get(visitorKey);
                if (!postLimitOffer || existingOffer.id !== postLimitOffer.id) {
                    return res.status(200).json({
                        success: true,
                        offer: {
                            id: existingOffer.id,
                            label: existingOffer.label,
                            isWinner: true
                        },
                        allocationToken: signAllocationToken(visitorKey, existingOffer.id, secret)
                    });
                }
                visitorAllocations.delete(visitorKey);
            }

            const candidateOffer = allocateOfferForCount(claimedCount);
            if (!candidateOffer) {
                return res.status(503).json({
                    success: false,
                    error: "NO_OFFERS_AVAILABLE"
                });
            }

            const persistedOffer = await persistVisitorAllocation(visitorKey, candidateOffer);
            const allocated = (persistedOffer && (!postLimitOffer || persistedOffer.id !== postLimitOffer.id))
                ? persistedOffer
                : candidateOffer;

            if (visitorAllocations.size >= 10000) {
                const oldestKey = visitorAllocations.keys().next().value;
                visitorAllocations.delete(oldestKey);
            }
            visitorAllocations.set(visitorKey, allocated);

            return res.status(200).json({
                success: true,
                offer: {
                    id: allocated.id,
                    label: allocated.label,
                    isWinner: true
                },
                allocationToken: signAllocationToken(visitorKey, allocated.id, secret)
            });
        } catch (error) {
            console.error("[Allocate Prize Error]", error);
            return res.status(500).json({
                success: false,
                error: "Failed to allocate prize. Please try again."
            });
        }
    }

    async function getClaims(req, res) {
        try {
            const mobile = req.query.mobileNumber || req.query.mobile;
            if (!mobile) {
                return res.status(400).json({
                    success: false,
                    error: "mobileNumber query parameter is required."
                });
            }

            const normalizedMobile = normalizeIndianMobileNumber(mobile);
            if (!normalizedMobile) {
                return res.status(400).json({
                    success: false,
                    error: "INVALID_MOBILE_NUMBER"
                });
            }

            const requestedOfferId = req.query.offerId || req.query.offer_id;
            let result;
            if (requestedOfferId) {
                const offer = getOfferById(String(requestedOfferId));
                if (!offer) {
                    return res.status(400).json({
                        success: false,
                        error: "INVALID_OFFER_ID"
                    });
                }
                result = await pool.query(
                    `SELECT ${CLAIM_COLUMNS}
                     FROM public.claims
                     WHERE normalized_mobile_number = $1 AND offer_id = $2
                     ORDER BY created_at DESC NULLS LAST, id DESC`,
                    [normalizedMobile, offer.id]
                );
            } else {
                result = await pool.query(
                    `SELECT ${CLAIM_COLUMNS}
                     FROM public.claims
                     WHERE normalized_mobile_number = $1
                     ORDER BY created_at DESC NULLS LAST, id DESC`,
                    [normalizedMobile]
                );
            }

            const claims = result.rows.map(toClaim);
            return res.status(200).json({
                success: true,
                claimed: claims.length > 0,
                claims,
                claim: claims[0] || null
            });
        } catch (error) {
            console.error("[GET Claim Error]", error);
            return res.status(500).json({
                success: false,
                error: "Failed to fetch claim status. Please try again."
            });
        }
    }

    async function createClaim(req, res) {
        try {
            if (isCampaignExpired(getNowMs())) {
                return res.status(410).json({
                    success: false,
                    error: "CAMPAIGN_EXPIRED",
                    message: "This campaign ended on January 31, 2027."
                });
            }

            const body = req.body || {};
            const fullName = body.fullName || body.name || body["Full Name"];
            const mobileNumber = body.mobileNumber || body.mobile || body.phone || body["Mobile Number"];
            const email = body.email || body.Email;
            const branch = String(body.branch || body.Branch || "").trim().toUpperCase();
            const offerLabel = body.offer || body.Offer || body.reward;
            const offerId = body.offerId || body.offer_id;

            if (!fullName || !mobileNumber || !branch) {
                return res.status(400).json({
                    success: false,
                    error: "fullName, mobileNumber and branch are required."
                });
            }

            if (!BRANCHES.has(branch)) {
                return res.status(400).json({
                    success: false,
                    error: "INVALID_BRANCH"
                });
            }

            const normalizedMobile = normalizeIndianMobileNumber(mobileNumber);
            if (!normalizedMobile) {
                return res.status(400).json({
                    success: false,
                    error: "INVALID_MOBILE_NUMBER"
                });
            }

            const resolution = resolveClaimableOffer(offerId, offerLabel);
            if (!resolution.offer) {
                const response = {
                    success: false,
                    error: resolution.error
                };
                if (resolution.error === "OFFER_ID_REQUIRED_FOR_AMBIGUOUS_LABEL") {
                    response.message = "offerId is required because this offer label is ambiguous.";
                }
                return res.status(400).json({
                    ...response
                });
            }

            const cleanText = value => String(value || "")
                .replace(/₹/g, "Rs.")
                .trim();
            const cleanName = cleanText(fullName);
            if (cleanName.length < 2) {
                return res.status(400).json({
                    success: false,
                    error: "fullName must contain at least two characters."
                });
            }
            const cleanEmail = email ? cleanText(email) : "Not Provided";
            const rawDate = body.claimDateTime ? new Date(body.claimDateTime) : new Date();
            const claimDateTime = Number.isNaN(rawDate.getTime()) ? new Date() : rawDate;
            const selectedOffer = resolution.offer;
            const visitorKey = typeof body.visitorId === "string" ? body.visitorId.trim() : "";
            const verifiedToken = verifyAllocationToken(body.allocationToken, visitorKey, secret);
            if (!verifiedToken || verifiedToken.o !== selectedOffer.id) {
                return res.status(400).json({
                    success: false,
                    error: "INVALID_ALLOCATION_TOKEN",
                    message: "Prize allocation could not be verified. Please refresh and try again."
                });
            }

            const runClaimInsert = async queryFn => {
                const existing = await queryFn(
                    `SELECT ${CLAIM_COLUMNS}
                     FROM public.claims
                     WHERE normalized_mobile_number = $1
                     ORDER BY created_at DESC NULLS LAST, id DESC
                     LIMIT 1`,
                    [normalizedMobile]
                );
                if (existing.rows.length > 0) return { duplicateRow: existing.rows[0], effectiveOffer: null };

                const claimedCount = await getActiveClaimCount(queryFn);
                const effectiveOffer = typeof resolveOfferForClaimCount === "function"
                    ? resolveOfferForClaimCount(claimedCount, selectedOffer)
                    : ((isMilestoneClaimNumber && isMilestoneClaimNumber(claimedCount + 1) && postLimitOffer)
                        ? postLimitOffer
                        : selectedOffer);

                await queryFn(
                    `INSERT INTO public.claims
                        (full_name, mobile_number, normalized_mobile_number, email, branch, offer,
                         offer_id, claim_date_time, created_at)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())`,
                    [
                        cleanName,
                        normalizedMobile,
                        normalizedMobile,
                        cleanEmail,
                        branch,
                        effectiveOffer.label,
                        effectiveOffer.id,
                        claimDateTime
                    ]
                );
                return { duplicateRow: null, effectiveOffer };
            };

            let claimResult;
            if (typeof pool.connect === "function") {
                const client = await pool.connect();
                try {
                    await client.query("BEGIN");
                    await client.query("SELECT pg_advisory_xact_lock(hashtext('diya_campaign_claim_lock'))");
                    claimResult = await runClaimInsert((sql, params) => client.query(sql, params));
                    if (claimResult.duplicateRow) {
                        await client.query("ROLLBACK");
                    } else {
                        await client.query("COMMIT");
                    }
                } catch (txError) {
                    await client.query("ROLLBACK").catch(() => {});
                    throw txError;
                } finally {
                    client.release();
                }
            } else {
                claimResult = await runClaimInsert((sql, params) => pool.query(sql, params));
            }

            if (claimResult.duplicateRow) return sendDuplicate(res, claimResult.duplicateRow);

            return res.status(200).json({
                success: true,
                offerId: claimResult.effectiveOffer.id,
                offer: claimResult.effectiveOffer.label
            });
        } catch (error) {
            if (error.code === "23505") {
                try {
                    const body = req.body || {};
                    const mobile = body.mobileNumber || body.mobile || body.phone || body["Mobile Number"];
                    const normalizedMobile = normalizeIndianMobileNumber(mobile);

                    if (normalizedMobile) {
                        const existing = await pool.query(
                            `SELECT ${CLAIM_COLUMNS}
                             FROM public.claims
                             WHERE normalized_mobile_number = $1
                             ORDER BY created_at DESC NULLS LAST, id DESC
                             LIMIT 1`,
                            [normalizedMobile]
                        );
                        if (existing.rows.length > 0) return sendDuplicate(res, existing.rows[0]);
                    }
                } catch (lookupError) {
                    console.error("[Duplicate Claim Lookup Error]", lookupError);
                    return res.status(500).json({
                        success: false,
                        error: "Failed to verify claim status. Please try again."
                    });
                }
            }

            console.error("[Submit Claim Error]", error);
            return res.status(500).json({
                success: false,
                error: "Failed to record claim. Please try again."
            });
        }
    }

    return { getClaims, createClaim, allocatePrize };
}

module.exports = { createClaimHandlers, resolveAllocationSecret, signAllocationToken, verifyAllocationToken };
