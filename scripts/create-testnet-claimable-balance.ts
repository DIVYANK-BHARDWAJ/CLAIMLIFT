/**
 * Disposable Stellar Testnet Claimable-Balance Fixture Script.
 *
 * Usage:
 *   CLAIMLIFT_RECIPIENT_PUBLIC_KEY=G... npx tsx scripts/create-testnet-claimable-balance.ts
 *   or:
 *   npx tsx scripts/create-testnet-claimable-balance.ts G...
 *
 * Optional env vars:
 *   CLAIMLIFT_FIXTURE_ASSET_CODE (default: TLIFT)
 *   CLAIMLIFT_FIXTURE_AMOUNT     (default: 100.0000000)
 *
 * Strictly Stellar Testnet only. Never prints secret keys.
 */
import {
  Asset,
  BASE_FEE,
  Claimant,
  Horizon,
  Keypair,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
} from "@stellar/stellar-sdk";

const TESTNET_HORIZON = "https://horizon-testnet.stellar.org";
const FRIENDBOT_URL = "https://friendbot.stellar.org";

async function fundTestnetAccount(publicKey: string): Promise<void> {
  const res = await fetch(`${FRIENDBOT_URL}?addr=${encodeURIComponent(publicKey)}`);
  if (!res.ok) {
    throw new Error(`Testnet Friendbot failed (${res.status}) for ${publicKey}.`);
  }
}

async function main(): Promise<void> {
  const recipientPublicKey = (
    process.env["CLAIMLIFT_RECIPIENT_PUBLIC_KEY"] ??
    process.argv[2] ??
    ""
  ).trim();

  if (!StrKey.isValidEd25519PublicKey(recipientPublicKey)) {
    throw new Error(
      "Provide a valid Stellar Testnet recipient public key via CLAIMLIFT_RECIPIENT_PUBLIC_KEY=G... or CLI argument.",
    );
  }

  const assetCode = (process.env["CLAIMLIFT_FIXTURE_ASSET_CODE"] ?? "TLIFT").trim();
  const amount = (process.env["CLAIMLIFT_FIXTURE_AMOUNT"] ?? "100.0000000").trim();

  const issuer = Keypair.random();
  const sponsor = Keypair.random();

  await Promise.all([
    fundTestnetAccount(issuer.publicKey()),
    fundTestnetAccount(sponsor.publicKey()),
  ]);

  const server = new Horizon.Server(TESTNET_HORIZON);
  const issuedAsset = new Asset(assetCode, issuer.publicKey());

  const sponsorAccount = await server.loadAccount(sponsor.publicKey());
  const trustTx = new TransactionBuilder(sponsorAccount, {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(Operation.changeTrust({ asset: issuedAsset }))
    .setTimeout(60)
    .build();
  trustTx.sign(sponsor);
  await server.submitTransaction(trustTx);

  const issuerAccount = await server.loadAccount(issuer.publicKey());
  const mintAndClaimTx = new TransactionBuilder(issuerAccount, {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.payment({
        destination: sponsor.publicKey(),
        asset: issuedAsset,
        amount,
      }),
    )
    .addOperation(
      Operation.createClaimableBalance({
        source: sponsor.publicKey(),
        asset: issuedAsset,
        amount,
        claimants: [new Claimant(recipientPublicKey, Claimant.predicateUnconditional())],
      }),
    )
    .setTimeout(60)
    .build();
  mintAndClaimTx.sign(issuer, sponsor);
  const submitted = await server.submitTransaction(mintAndClaimTx);

  const balances = await server
    .claimableBalances()
    .claimant(recipientPublicKey)
    .limit(5)
    .order("desc")
    .call();

  const createdBalance = balances.records.find(
    (rec) => rec.asset === `${assetCode}:${issuer.publicKey()}`,
  );

  console.log(
    JSON.stringify(
      {
        network: "TESTNET",
        recipientPublicKey,
        issuerPublicKey: issuer.publicKey(),
        assetCode,
        amount,
        balanceId: createdBalance?.id ?? null,
        txHash: submitted.hash,
        ledger: submitted.ledger,
      },
      null,
      2,
    ),
  );
}

main().catch((err: unknown) => {
  console.error(
    err instanceof Error ? err.message : "Failed to create Testnet claimable-balance fixture.",
  );
  process.exit(1);
});
