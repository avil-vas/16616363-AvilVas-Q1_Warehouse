// Central config, read once from .env
require('dotenv').config();

module.exports = {
  db: {
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3307),
    user: process.env.DB_USER || 'warehouse',
    password: process.env.DB_PASSWORD || 'warehousepw',
    database: process.env.DB_NAME || 'warehouse',
    // Pool sized for shift-peak concurrency (50 handhelds, 100-200 tps).
    connectionLimit: Number(process.env.DB_POOL_SIZE || 20),
  },
  port: Number(process.env.PORT || 3000),
};
