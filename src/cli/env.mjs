// Secrets come only from .env (never from arguments, never printed). Keys:
//   DEPLOYER_PRIVATE_KEY  the wallet that holds the channel's circuit (pays gas and the container fee)
//   TAPERELAY_KEY         the channel's TapeRelay developer key (trk1_…), written by create-channel
//   CHANNEL               the channel's circuit name, written by create-channel
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const ENV_PATH = resolve(process.cwd(), '.env');

export function loadEnv() {
  if (existsSync(ENV_PATH)) process.loadEnvFile(ENV_PATH);
  return {
    privateKey: process.env.DEPLOYER_PRIVATE_KEY || null,
    taperelayKey: process.env.TAPERELAY_KEY || null,
    channel: process.env.CHANNEL || null,
  };
}

/** One .env can hold several channels: TAPERELAY_KEY_12_2_265=trk1_… per channel, TAPERELAY_KEY as the default */
export const keyVarFor = (channel) => `TAPERELAY_KEY_${String(channel).replace(/\.tape$/, '').replace(/\./g, '_')}`;
export const taperelayKeyFor = (channel) => process.env[keyVarFor(channel)] || process.env.TAPERELAY_KEY || null;

/** Set or replace one KEY=value line in .env without printing it */
export function saveEnv(key, value) {
  if (!/^[A-Z_][A-Z0-9_]*$/.test(key) || /[\r\n]/.test(value)) throw new Error('bad .env entry');
  const text = existsSync(ENV_PATH) ? readFileSync(ENV_PATH, 'utf8') : '';
  const lines = text.split(/\r?\n/).filter((l) => l !== '' && !l.startsWith(`${key}=`));
  lines.push(`${key}=${value}`);
  writeFileSync(ENV_PATH, lines.join('\n') + '\n', { mode: 0o600 });
  process.env[key] = value;
}

export const normalizeKey = (k) => (k && /^(0x)?[0-9a-fA-F]{64}$/.test(k.trim()) ? (k.trim().startsWith('0x') ? k.trim() : '0x' + k.trim()) : null);
