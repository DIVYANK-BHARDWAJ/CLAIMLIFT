# Wallet Integration & Canonical Transaction Engineering

Milestone 4 introduces real Stellar wallet connectivity behind an adapter interface (`src/lib/wallet/`), the canonical 4-operation atomic transaction builder (`src/stellar/tx-builder.ts`), and the independent XDR decoder and signature verifier (`src/stellar/tx-verifier.ts`).

> **Note:** Your Milestone 4 prompt appeared truncated at operation `4`. Operation 4 follows the specification in `CLAIMLIFT_2.0_PRD.pdf` §9 (_Recipient pays the agreed asset compensation amount to the provider_).

## Wallet Adapter Architecture

| File                                            | Responsibility                                                                                                                                                           |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/lib/wallet/adapter.ts`                     | Framework-agnostic `WalletAdapter` interface, `WalletConnectionState`, and `WalletAdapterError` codes.                                                                   |
| `src/lib/wallet/stellar-wallets-kit-adapter.ts` | Concrete implementation wrapping `@creit.tech/stellar-wallets-kit` v2 (`Freighter`, `xBull`, `Lobstr`, `Albedo`), lazily initialized client-side for `Networks.TESTNET`. |
| `src/lib/wallet/wallet-context.tsx`             | React context provider (`WalletProvider` / `useWallet`) wiring connect, disconnect, account-change events, and Testnet-guarded signing requests.                         |
| `src/components/layout/wallet-button.tsx`       | Header wallet connect/disconnect control with dismissible error feedback.                                                                                                |

### Security Invariants

- Never requests, accepts, or stores a user's secret key (`S...`).
- Never produces fake or simulated signatures.
- Verifies `networkPassphrase === "Test SDF Network ; September 2015"` before returning a connected state and again before signing. Never silently switches to Mainnet.

## Canonical 4-Operation Atomic Recovery Transaction

Constructed by `buildCanonicalRecoveryTransaction()` in `src/stellar/tx-builder.ts`:

- **Outer source account:** `providerPublicKey` (pays base network fee & holds sequence number so the recipient needs no pre-existing spendable XLM).
- **Memo:** `Memo.none()` (any memo is rejected by the verifier).
- **Time bounds:** Finite `minTimeUnix` and `maxTimeUnix` (`maxTimeUnix > minTimeUnix`).
- **Fee-bump envelopes:** Rejected by policy.

Exact operation order:

1. `payment` — **source:** provider, **destination:** recipient, **asset:** native `XLM`, **amount:** agreed outright XLM funding (explicitly not native reserve sponsorship).
2. `changeTrust` — **source:** recipient, **asset:** exact issued asset (`code` + `issuer`).
3. `claimClaimableBalance` — **source:** recipient, **balanceId:** exact existing claimable balance ID.
4. `payment` — **source:** recipient, **destination:** provider, **asset:** exact issued asset (`code` + `issuer`), **amount:** agreed provider compensation.

## Independent Decoder & Signature Verifier

`verifyCanonicalRecoveryTransaction(xdr, expected)` in `src/stellar/tx-verifier.ts` decodes XDR independently and rejects:

- Non-Testnet network passphrases.
- `FeeBumpTransaction` envelopes.
- Non-`none` memos.
- Missing or non-finite time bounds.
- Any operation count other than `4`.
- Wrong operation order, type, source, destination, asset code, asset issuer, balance ID, or stroops amount.
- Excessive transaction fee when `maxFeeStroops` is supplied.

`assertTransactionSignedBy(xdr, signerPublicKey, networkPassphrase)` cryptographically verifies that the decoded transaction carries a valid signature from the required Ed25519 signer against `tx.hash()`.
