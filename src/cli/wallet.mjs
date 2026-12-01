// The holder's wallet in Node: a { call, send } chain adapter for TapeRelay's starter.mjs and siteregistry.mjs, sending on
// X Layer mainnet and waiting for each receipt. Every transaction it sends is kept in `sent`, so the caller can record hashes.
import { createPublicClient, createWalletClient, http, defineChain, formatEther } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { OPERATORS, CHAIN_ID } from '../shared/config.mjs';

export const xlayer = defineChain({
  id: CHAIN_ID, name: 'X Layer', nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 },
  rpcUrls: { default: { http: [OPERATORS[0].url] } },
});

export const publicChain = () => {
  const pub = createPublicClient({ chain: xlayer, transport: http(OPERATORS[0].url, { retryCount: 3, retryDelay: 800 }) });
  return { pub, call: async ({ to, data }) => (await pub.call({ to, data })).data ?? '0x' };
};

export function walletChain(privateKey) {
  const account = privateKeyToAccount(privateKey);
  const { pub, call } = publicChain();
  const wal = createWalletClient({ account, chain: xlayer, transport: http(OPERATORS[0].url, { retryCount: 3, retryDelay: 800 }) });
  const sent = [];
  return {
    address: account.address,
    pub,
    sent,
    call,
    balance: async () => pub.getBalance({ address: account.address }),
    async send({ to, data, value = 0n, onSent }) {
      const hash = await wal.sendTransaction({ to, data, value: BigInt(value) });
      try { onSent?.(hash); } catch { /* recording the hash must not break the send */ }
      const rc = await pub.waitForTransactionReceipt({ hash, timeout: 180_000 });
      sent.push({ hash, block: Number(rc.blockNumber), to, gasUsed: rc.gasUsed, fee: rc.gasUsed * rc.effectiveGasPrice + BigInt(value) });
      if (rc.status !== 'success') throw Object.assign(new Error(`transaction ${hash} failed on chain`), { code: 'tx-failed' });
      return { status: '0x1', blockNumber: rc.blockNumber, transactionHash: hash, logs: rc.logs.map((l) => ({ address: l.address, topics: l.topics, data: l.data })) };
    },
    spent: () => sent.reduce((a, t) => a + t.fee, 0n),
    fmt: (wei) => `${formatEther(wei)} OKB`,
  };
}
