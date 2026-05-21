import { readFile, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closePool, transaction } from './pool.js';

const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const migrationsDir = join(rootDir, 'migrations');

async function migrate() {
  const files = (await readdir(migrationsDir)).filter((file) => file.endsWith('.sql')).sort();
  await transaction(async (client) => {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    for (const file of files) {
      const existing = await client.query('SELECT 1 FROM schema_migrations WHERE name = $1', [file]);
      if (existing.rowCount) continue;
      const sql = await readFile(join(migrationsDir, file), 'utf8');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
      console.log(`Applied migration ${file}`);
    }
  });
}

migrate()
  .then(async () => {
    await closePool();
    console.log('Database migrations complete.');
  })
  .catch(async (error) => {
    await closePool();
    console.error(error);
    process.exitCode = 1;
  });
