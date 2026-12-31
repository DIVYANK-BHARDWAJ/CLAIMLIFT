// Local Testnet preview only. Keep database selection independent of shell credentials.
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const name = "claimlift-preview-pg";
const label = "claimlift.preview=v1";
const prisma = "node_modules/prisma/build/index.js";
const next = "node_modules/next/dist/bin/next";
function stop(message) {
  console.error(message);
  process.exit(1);
}
function docker(...args) {
  return execFileSync("docker", args, { encoding: "utf8" }).trim();
}
function run(command, args) {
  const result = spawnSync(command, args, { stdio: "inherit" });
  if (result.error) stop(result.error.message);
  if (result.status !== 0) process.exit(result.status ?? 1);
}

if (!existsSync(prisma) || !existsSync(next)) stop("Run npm ci first.");
if ([".env", ".env.local", ".env.development", ".env.development.local"].some((p) => existsSync(p))) {
  stop("Preview requires a fresh clone without active env files. Your files are unchanged.");
}
if (process.env.DOCKER_HOST || process.env.DOCKER_CONTEXT) stop("Use the local default Docker connection.");
try {
  const endpoint = docker("context", "inspect", "--format", "{{.Endpoints.docker.Host}}");
  if (!/^(unix|npipe):/.test(endpoint)) stop("Select a local Docker context first.");
  docker("info", "--format", "{{.ServerVersion}}");
} catch {
  stop("Start Docker Desktop or Docker Engine, then try again.");
}

const existing = docker("ps", "-a", "--filter", "name=^/" + name + "$", "--format", "{{.Names}}");
if (!existing) {
  console.log("Creating local PostgreSQL. The first image download may take a minute.");
  process.env.POSTGRES_PASSWORD = randomBytes(24).toString("hex");
  run("docker", ["run", "-d", "--name", name, "--label", label, "-e", "POSTGRES_PASSWORD",
    "-e", "POSTGRES_DB=claimlift_dev", "-p", "127.0.0.1:55433:5432", "postgres:16-alpine"]);
  delete process.env.POSTGRES_PASSWORD;
}
const [container] = JSON.parse(docker("inspect", name));
if (container.Config.Labels?.["claimlift.preview"] !== "v1") stop("Container name already in use.");
if (!container.State.Running) docker("start", name);
const password = container.Config.Env.find((v) => v.startsWith("POSTGRES_PASSWORD="))?.split("=")[1];
if (!/^[a-f0-9]{48}$/.test(password ?? "")) stop("Unexpected preview database configuration.");
if (docker("port", name, "5432/tcp") !== "127.0.0.1:55433") stop("Unexpected database port binding.");

console.log("Waiting for PostgreSQL...");
for (let i = 0; i < 60; i++) {
  const probe = spawnSync("docker", ["exec", name, "pg_isready", "-h", "127.0.0.1",
    "-U", "postgres", "-d", "claimlift_dev"], { stdio: "ignore" });
  if (probe.status === 0) break;
  if (i === 59) stop("Database still starting. Check docker logs claimlift-preview-pg.");
  await sleep(1000);
}
const url = "postgresql://postgres:" + password + "@127.0.0.1:55433/claimlift_dev";
for (const key of Object.keys(process.env)) {
  if (/^(CLAIMLIFT_|NEXT_PUBLIC_|DEMO_|PROVIDER_|BACKUP_DATABASE_URL)/i.test(key)) delete process.env[key];
}
Object.assign(process.env, {
  NODE_ENV: "development", DATABASE_URL: url, DIRECT_URL: url,
  NEXT_PUBLIC_STELLAR_NETWORK: "TESTNET", DEMO_CLAIM_ENABLED: "false",
  CLAIMLIFT_CSRF_SECRET: randomBytes(32).toString("hex"),
  CLAIMLIFT_ALLOWED_ORIGINS: "http://localhost:3000",
});
if (process.argv[2] === "worker") {
  run(process.platform === "win32" ? "cmd.exe" : "npx",
    [...(process.platform === "win32" ? ["/d", "/c", "npx"] : []), "--yes", "tsx@4", "src/worker/run-worker.ts"]);
} else {
  run(process.execPath, [prisma, "generate"]);
  run(process.execPath, [prisma, "migrate", "deploy"]);
  run(process.execPath, [next, "dev", "--webpack", "--hostname", "localhost", "--port", "3000"]);
}
