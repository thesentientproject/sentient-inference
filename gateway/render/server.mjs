// Render entry point: run the same Node runtime as local/Docker/Termux.
process.env.HOST = process.env.HOST || '0.0.0.0';
process.env.PORT = process.env.PORT || '10000';
await import('../scripts/local-server.mjs');
