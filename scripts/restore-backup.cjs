'use strict';

try {
  require('dotenv').config({ quiet: true });
} catch {
  // Optional in CI environments where secrets come directly from env vars
}

const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { decryptBuffer } = require('./backupCrypto.cjs');

function printHelp() {
  console.log(`
Smart Backup Verification & Restore Utility
===========================================

Environment variables required:
  BACKUP_ENCRYPTION_KEY   Secret passphrase used to decrypt .sql.gz.enc archives
  DATABASE_URL            Target PostgreSQL connection string (only for --restore-db)

Commands:
  node scripts/restore-backup.cjs --verify <backup.sql.gz.enc>
      Decrypts & decompresses in memory, verifies integrity, and prints table/row counts.

  node scripts/restore-backup.cjs --decrypt <backup.sql.gz.enc> [--out <output.sql>]
      Decrypts & decompresses an archive to a plain .sql file for manual inspection/psql.

  node scripts/restore-backup.cjs --restore-db <backup.sql.gz.enc> --confirm-restore
      Restores the decrypted SQL directly into DATABASE_URL using psql (ON_ERROR_STOP=1).
      Automatically switches Supabase Supavisor port 6543 -> 5432 for psql session compatibility.

Restoring Cloudflare R2 Files (via rclone):
  # Restore latest mirrored production files:
  rclone copy "r2-backup:<BACKUP_BUCKET>/r2-mirror" "r2-prod:<PROD_BUCKET>" --fast-list

  # Restore files deleted/overwritten on a specific date:
  rclone copy "r2-backup:<BACKUP_BUCKET>/r2-archive/YYYY-MM-DD" "r2-prod:<PROD_BUCKET>" --fast-list
`.trim());
}

/**
 * Rewrites Supabase pooler transaction port (6543) to session port (5432) for psql compatibility.
 */
function normalizePostgresSessionUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.hostname.includes('pooler.supabase.com') && (!parsed.port || parsed.port === '6543')) {
      parsed.port = '5432';
      return parsed.toString();
    }
    return rawUrl;
  } catch {
    return rawUrl;
  }
}

/**
 * Decrypts and gunzips a .sql.gz.enc archive into a Buffer + inspects SQL stats.
 */
function unpackArchive(archivePath) {
  const key = process.env.BACKUP_ENCRYPTION_KEY || '';
  if (!fs.existsSync(archivePath)) {
    throw new Error(`Backup archive not found: ${archivePath}`);
  }
  const encBuf = fs.readFileSync(archivePath);
  const gzBuf = decryptBuffer(encBuf, key);
  let sqlBuf;
  try {
    sqlBuf = zlib.gunzipSync(gzBuf);
  } catch (err) {
    throw new Error(`Archive gunzip failed: ${err.message}`);
  }

  const sqlText = sqlBuf.toString('utf8');
  const lines = sqlText.split(/\r?\n/);
  const deterministicLines = lines.filter(
    (line) => !line.startsWith('--') && !line.startsWith('\\restrict ') && !line.startsWith('\\unrestrict ')
  );
  const contentHash = crypto.createHash('sha256').update(deterministicLines.join('\n')).digest('hex');

  const createTableCount = (sqlText.match(/CREATE TABLE\b/gi) || []).length;
  const copyCount = (sqlText.match(/^COPY\s+/gm) || []).length;
  const insertCount = (sqlText.match(/^INSERT INTO\s+/gm) || []).length;

  return {
    encryptedBytes: encBuf.length,
    gzipBytes: gzBuf.length,
    sqlBytes: sqlBuf.length,
    contentHash,
    createTableCount,
    copyCount,
    insertCount,
    sqlBuf
  };
}

function parseCliArgs(argv) {
  const args = argv.slice(2);
  const opts = {
    mode: null,
    file: null,
    out: null,
    confirmRestore: false
  };

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--help' || a === '-h') {
      opts.mode = 'help';
    } else if (a === '--verify') {
      opts.mode = 'verify';
      opts.file = args[++i];
    } else if (a === '--decrypt') {
      opts.mode = 'decrypt';
      opts.file = args[++i];
    } else if (a === '--restore-db') {
      opts.mode = 'restore-db';
      opts.file = args[++i];
    } else if (a === '--out') {
      opts.out = args[++i];
    } else if (a === '--confirm-restore') {
      opts.confirmRestore = true;
    } else {
      throw new Error(`Unknown argument: ${a}`);
    }
  }
  return opts;
}

function main() {
  let opts;
  try {
    opts = parseCliArgs(process.argv);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    printHelp();
    process.exit(1);
  }

  if (!opts.mode || opts.mode === 'help') {
    printHelp();
    process.exit(0);
  }

  if (!opts.file) {
    console.error('Error: Missing backup file path.');
    printHelp();
    process.exit(1);
  }

  if (opts.mode === 'verify') {
    const info = unpackArchive(opts.file);
    console.log('Backup Archive Verified Successfully:');
    console.log(`  File:             ${opts.file}`);
    console.log(`  Encrypted size:   ${info.encryptedBytes} bytes`);
    console.log(`  Compressed size:  ${info.gzipBytes} bytes`);
    console.log(`  SQL size:         ${info.sqlBytes} bytes`);
    console.log(`  Content SHA-256:  ${info.contentHash}`);
    console.log(`  CREATE TABLEs:    ${info.createTableCount}`);
    console.log(`  COPY blocks:      ${info.copyCount}`);
    console.log(`  INSERT rows:      ${info.insertCount}`);
    return;
  }

  if (opts.mode === 'decrypt') {
    const info = unpackArchive(opts.file);
    const defaultOut = opts.file.replace(/(\.sql)?\.gz\.enc$/i, '') + '.sql';
    const outPath = opts.out || defaultOut;
    fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
    fs.writeFileSync(outPath, info.sqlBuf);
    console.log(`Decrypted & decompressed ${opts.file} -> ${outPath} (${info.sqlBytes} bytes, ${info.createTableCount} tables)`);
    return;
  }

  if (opts.mode === 'restore-db') {
    if (!opts.confirmRestore) {
      console.error('Refusing to restore database without --confirm-restore flag (destructive operation).');
      process.exit(1);
    }
    const rawDbUrl = (process.env.DATABASE_URL || '').trim();
    if (!rawDbUrl) {
      console.error('Error: DATABASE_URL environment variable is required for --restore-db.');
      process.exit(1);
    }
    const restoreUrl = normalizePostgresSessionUrl(rawDbUrl);
    const info = unpackArchive(opts.file);
    const tmpSql = path.join(os.tmpdir(), `restore_${Date.now()}_${process.pid}.sql`);
    try {
      fs.writeFileSync(tmpSql, info.sqlBuf);
      console.log(`Restoring ${opts.file} (${info.createTableCount} tables, ${info.sqlBytes} bytes SQL) via psql...`);
      execFileSync('psql', [restoreUrl, '-v', 'ON_ERROR_STOP=1', '-f', tmpSql], { stdio: 'inherit' });
      console.log('Database restore completed successfully.');
    } finally {
      try {
        if (fs.existsSync(tmpSql)) fs.unlinkSync(tmpSql);
      } catch {
        // ignore temp cleanup failure
      }
    }
  }
}

try {
  main();
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(1);
}
