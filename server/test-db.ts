import db from './db/connection.js';
import initializeSchema from './db/schema.js';

async function test() {
  console.log('Initializing DB...');
  await db.init();
  console.log('DB Initialized. Initializing Schema...');
  initializeSchema();
  console.log('Schema initialized successfully!');
  db.exec('INSERT INTO roles (name, description) VALUES ("TEST_ROLE", "Test Description");');
  const row = db.prepare('SELECT * FROM roles WHERE name = ?').get('TEST_ROLE');
  console.log('Retrieved row:', row);
}

test().catch(console.error);
