const { Pool } = require('pg');
const { createClaimHandlers } = require('./claim-handlers');
const { createPool, createCampaignDatabaseCheck, sendDatabaseNotReady } = require('./_db');

const connectionString = process.env.POSTGRES_URL || process.env.DATABASE_URL;
const pool = createPool(Pool, connectionString, process.env);
const isDiyaCampaignDatabase = createCampaignDatabaseCheck(pool);

const claimHandlers = createClaimHandlers(pool);

module.exports = async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,POST');
    res.setHeader(
        'Access-Control-Allow-Headers',
        'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version'
    );

    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }

    if (req.method !== 'GET' && req.method !== 'POST') {
        return res.status(405).json({ success: false, error: 'Method Not Allowed' });
    }

    if (!(await isDiyaCampaignDatabase())) return sendDatabaseNotReady(res);

    return claimHandlers.allocatePrize(req, res);
};
