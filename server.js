const express = require('express');
const cors = require('cors');
const { Pool } = require('pg');
const { createClaimHandlers } = require('./api/claim-handlers');
const { createDatabaseSchemaDiagnostic } = require('./api/database-schema-diagnostic');
const { loadBackendConfig } = require('./api/backend-config');
const { createPool, createCampaignDatabaseCheck, sendDatabaseNotReady } = require('./api/_db');

const backendConfig = loadBackendConfig(require('dotenv'), process.env);
console.log(`[Diya Backend] Environment file selected: ${backendConfig.envFile}`);
console.log(`[Diya Backend] Database URL variable selected: ${backendConfig.databaseUrlVariable || 'none (local connection settings)'}`);

const app = express();
const PORT = process.env.PORT || 5000;

// Middleware
app.use(cors());
app.use(express.json());

// PostgreSQL Connection Pool for the separate Diya Gold & Diamonds database.
// Supports Neon POSTGRES_URL / DATABASE_URL connection strings and local DB_* settings.
// createPool refuses any target that looks like the Arabian Majlis database.
const pool = createPool(Pool, backendConfig.connectionString, process.env);
const isDiyaCampaignDatabase = createCampaignDatabaseCheck(pool);

pool.on('error', (err) => {
    console.error('[PostgreSQL Pool Error]', err.code || 'unknown error');
});

/**
 * Health Check Endpoint
 * Verifies PostgreSQL database connectivity
 */
app.get('/api/health', async (req, res) => {
    try {
        await pool.query('SELECT 1');
        return res.status(200).json({
            success: true,
            database: "connected"
        });
    } catch (err) {
        console.error('[Health Check Error]', err.code || 'unknown error');
        return res.status(500).json({
            success: false,
            database: "disconnected",
            error: "Database connection failed."
        });
    }
});

app.get('/api/health/schema', createDatabaseSchemaDiagnostic(pool));

// Claims are only read or written once the database is verified as the Diya campaign database.
app.use('/api/claims', async (req, res, next) => {
    if (await isDiyaCampaignDatabase()) return next();
    return sendDatabaseNotReady(res);
});

const claimHandlers = createClaimHandlers(pool);
app.get('/api/claims', claimHandlers.getClaims);
app.post('/api/claims', claimHandlers.createClaim);

// Start Express Server
app.listen(PORT, () => {
    console.log(`[Diya Backend] Server listening on http://127.0.0.1:${PORT}`);
});
