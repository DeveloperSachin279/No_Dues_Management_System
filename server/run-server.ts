import express from 'express';
import cors from 'cors';
import db from './db/connection.js';

console.log('Step 1: Imports succeeded');

const app = express();
app.use(cors());
app.use(express.json());

app.get('/api/health', (req, res) => {
  res.json({ ok: true, timestamp: Date.now() });
});

async function main() {
  console.log('Step 2: Initializing DB...');
  await db.init();
  console.log('Step 3: DB Initialized');

  const server = app.listen(5000, () => {
    console.log('Step 4: Server listening on port 5000');
  });

  server.on('error', (err) => {
    console.error('Server listen error:', err);
  });
}

main().catch(console.error);
