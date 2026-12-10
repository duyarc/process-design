'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const MAGIC = Buffer.from('PBK1', 'ascii');
const SALT_LEN = 16;
const IV_LEN = 12;
const TAG_LEN = 16;
const KEY_LEN = 32;
const HEADER_LEN = MAGIC.length + SALT_LEN + IV_LEN + TAG_LEN;
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 };

/**
 * Derives a 256-bit AES key from a passphrase and random salt via scrypt.
 */
function deriveKey(passphrase, salt) {
  if (typeof passphrase !== 'string' || passphrase.length < 12) {
    throw new Error('BACKUP_ENCRYPTION_KEY must be a string of at least 12 characters.');
  }
  return crypto.scryptSync(passphrase, salt, KEY_LEN, SCRYPT_PARAMS);
}

/**
 * Encrypts an arbitrary Buffer with AES-256-GCM authenticated encryption.
 * Binary layout: [PBK1 (4B)][salt (16B)][iv (12B)][authTag (16B)][ciphertext]
 */
function encryptBuffer(plainBuffer, passphrase) {
  if (!Buffer.isBuffer(plainBuffer)) {
    throw new TypeError('plainBuffer must be a Buffer.');
  }
  const salt = crypto.randomBytes(SALT_LEN);
  const iv = crypto.randomBytes(IV_LEN);
  const key = deriveKey(passphrase, salt);

  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainBuffer), cipher.final()]);
  const tag = cipher.getAuthTag();

  return Buffer.concat([MAGIC, salt, iv, tag, encrypted]);
}

/**
 * Decrypts a PBK1-formatted AES-256-GCM Buffer and verifies authenticity.
 */
function decryptBuffer(encBuffer, passphrase) {
  if (!Buffer.isBuffer(encBuffer) || encBuffer.length < HEADER_LEN) {
    throw new Error('Invalid backup archive: file is too small or corrupted.');
  }
  if (!encBuffer.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error('Invalid backup archive: unrecognized header magic.');
  }

  let offset = MAGIC.length;
  const salt = encBuffer.subarray(offset, offset + SALT_LEN);
  offset += SALT_LEN;
  const iv = encBuffer.subarray(offset, offset + IV_LEN);
  offset += IV_LEN;
  const tag = encBuffer.subarray(offset, offset + TAG_LEN);
  offset += TAG_LEN;
  const ciphertext = encBuffer.subarray(offset);

  const key = deriveKey(passphrase, salt);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);

  try {
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new Error('Decryption failed: wrong BACKUP_ENCRYPTION_KEY or tampered backup archive.');
  }
}

function encryptFile(inputPath, outputPath, passphrase) {
  const plain = fs.readFileSync(inputPath);
  const encrypted = encryptBuffer(plain, passphrase);
  fs.mkdirSync(path.dirname(path.resolve(outputPath)), { recursive: true });
  fs.writeFileSync(outputPath, encrypted);
  return { inputBytes: plain.length, outputBytes: encrypted.length };
}

function decryptFile(inputPath, outputPath, passphrase) {
  const encrypted = fs.readFileSync(inputPath);
  const plain = decryptBuffer(encrypted, passphrase);
  fs.mkdirSync(path.dirname(path.resolve(outputPath)), { recursive: true });
  fs.writeFileSync(outputPath, plain);
  return { inputBytes: encrypted.length, outputBytes: plain.length };
}

if (require.main === module) {
  const [, , mode, inputPath, outputPath] = process.argv;
  const key = process.env.BACKUP_ENCRYPTION_KEY || '';

  if (!mode || !inputPath || !outputPath || (mode !== 'encrypt' && mode !== 'decrypt')) {
    console.error('Usage: node scripts/backupCrypto.cjs <encrypt|decrypt> <inputPath> <outputPath>');
    console.error('Requires BACKUP_ENCRYPTION_KEY environment variable (min 12 chars).');
    process.exit(1);
  }

  try {
    if (mode === 'encrypt') {
      const stats = encryptFile(inputPath, outputPath, key);
      console.log(`Encrypted ${inputPath} (${stats.inputBytes} bytes) -> ${outputPath} (${stats.outputBytes} bytes)`);
    } else {
      const stats = decryptFile(inputPath, outputPath, key);
      console.log(`Decrypted ${inputPath} (${stats.inputBytes} bytes) -> ${outputPath} (${stats.outputBytes} bytes)`);
    }
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }
}

module.exports = {
  MAGIC,
  encryptBuffer,
  decryptBuffer,
  encryptFile,
  decryptFile
};
