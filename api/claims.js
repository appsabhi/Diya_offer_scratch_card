const { Pool } = require('pg');
const { createClaimHandlers } = require('./claim-handlers');
const { createPool, createCampaignDatabaseCheck, sendDatabaseNotReady } = require('./_db');

// Shared PostgreSQL Pool instance across serverless warm invocations.
// Must point at the separate Diya Gold & Diamonds database; Majlis targets are refused.
const connectionString = process.env.POSTGRES_URL || process.env.DATABASE_URL;
const pool = createPool(Pool, connectionString, process.env);
const isDiyaCampaignDatabase = createCampaignDatabaseCheck(pool);

const claimHandlers = createClaimHandlers(pool);

module.exports = async function handler(req, res) {
    // Set CORS headers for security and cross-origin compatibility
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
    res.setHeader(
        'Access-Control-Allow-Headers',
        'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version'
    );

    // Handle preflight OPTIONS request
    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }

    if (req.method !== 'GET' && req.method !== 'POST') {
        return res.status(405).json({ success: false, error: 'Method Not Allowed' });
    }

    if (!(await isDiyaCampaignDatabase())) return sendDatabaseNotReady(res);

    if (req.method === 'GET') return claimHandlers.getClaims(req, res);
    return claimHandlers.createClaim(req, res);
};
