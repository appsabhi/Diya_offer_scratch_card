const { Pool } = require('pg');
const { createPool } = require('./_db');

const connectionString = process.env.POSTGRES_URL || process.env.DATABASE_URL;
const pool = createPool(Pool, connectionString, process.env);

module.exports = async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Type', 'application/json');

    try {
        await pool.query('SELECT 1');
        return res.status(200).json({
            success: true,
            database: "connected"
        });
    } catch (err) {
        // Log only the error code; never return raw database errors to the client.
        console.error('[Vercel Health Check Error]', err.code || 'unknown error');
        return res.status(500).json({
            success: false,
            database: "disconnected",
            error: "Database connection failed."
        });
    }
};
