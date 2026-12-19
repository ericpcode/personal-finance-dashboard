#!/usr/bin/env node
// Static check of deploy/docker-compose.yml and the files around it. It needs
// `docker compose` to render the config (nothing is pulled, built, or started),
// and never reads a real .env: it renders with deploy/.env.example.
//
//   node .github/scripts/compose-check.mjs
//
// Prints one ::error:: line per problem and exits 1 if there is any. The rules
// are the deployment's promises (docs/DEPLOYMENT.md): nothing public, nothing
// privileged, every service locked down, no secrets in the repository.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DEPLOY = join(ROOT, "deploy");

// Services that may sit on the network with a route to the internet.
const MAY_REACH_INTERNET = new Set(["api", "jobs", "tailscale", "web-local"]);
// Services that need no network access to the host or the internet at all.
const INTERNAL_ONLY = new Set(["web"]);
// The only service that may write to its root filesystem (see its comment).
const MAY_WRITE_ROOT = new Set(["tailscale"]);
// Variables only the jobs may see (the api, web, and sidecar get none).
const JOBS_ONLY = [
  /^TOKEN_ENCRYPTION_KEY$/,
  /^BACKUP_ENCRYPTION_KEY$/,
  /^PLAID_/,
  /^DISCORD_/,
];

/** Problems with one rendered config (from `docker compose config --format json`). */
export function checkRendered(
  label,
  config,
  { allowPublished = [], allowBind = [] } = {},
) {
  const problems = [];
  const bad = (text) => problems.push(`${label}: ${text}`);
  const services = config.services ?? {};

  for (const [name, s] of Object.entries(services)) {
    const at = `service ${name}`;
    if (!s.security_opt?.includes("no-new-privileges:true"))
      bad(`${at} must set security_opt no-new-privileges:true`);
    if (!s.cap_drop?.includes("ALL"))
      bad(`${at} must drop all capabilities (cap_drop: ALL)`);
    if (s.cap_add?.length) bad(`${at} must not add capabilities`);
    if (s.privileged) bad(`${at} must not be privileged`);
    if (s.network_mode === "host" || s.pid === "host" || s.ipc === "host")
      bad(`${at} must not share the host's network, pid, or ipc namespace`);
    if (s.devices?.length) bad(`${at} must not map devices`);
    if (["root", "0", "0:0", "root:root"].includes(String(s.user ?? "")))
      bad(`${at} must not run as root`);
    if (!s.mem_limit) bad(`${at} needs a memory limit`);
    if (!s.restart) bad(`${at} needs a restart policy`);
    if (!MAY_WRITE_ROOT.has(name) && s.read_only !== true)
      bad(`${at} must have a read-only root filesystem`);
    if (s.image === undefined) bad(`${at} needs an image name`);

    for (const v of s.volumes ?? []) {
      if (/docker\.sock/.test(v.source ?? ""))
        bad(`${at} must not mount the Docker socket`);
      if (v.type === "bind") {
        const ok = allowBind.some(
          (a) =>
            a.service === name &&
            a.target === v.target &&
            (a.readOnly ? v.read_only === true : true),
        );
        if (!ok)
          bad(`${at} has a bind mount at ${v.target} that is not allowed`);
      }
    }

    for (const v of s.volumes ?? []) {
      // The backups and the rclone login belong to the jobs service alone.
      if (
        name !== "jobs" &&
        ["backups", "rclone_config"].includes(v.source ?? "")
      ) {
        bad(`${at} must not mount the ${v.source} volume (only jobs may)`);
      }
    }

    for (const key of Object.keys(s.environment ?? {})) {
      if (key === "DEV_ALLOW_EMPTY_TOKEN")
        bad(
          `${at} must not be given DEV_ALLOW_EMPTY_TOKEN (development only, never deployed)`,
        );
      if (name !== "jobs" && JOBS_ONLY.some((re) => re.test(key)))
        bad(`${at} must not be given ${key} (only jobs may)`);
    }

    const nets = Object.keys(s.networks ?? {});
    if (
      INTERNAL_ONLY.has(name) &&
      (nets.length !== 1 || nets[0] !== "internal")
    )
      bad(`${at} must be on the internal network only`);
    if (nets.includes("egress") && !MAY_REACH_INTERNET.has(name))
      bad(`${at} must not be on the egress network`);

    const published = s.ports ?? [];
    for (const p of published) {
      const ok =
        allowPublished.some((a) => a.service === name) &&
        p.host_ip === "127.0.0.1";
      if (!ok)
        bad(
          `${at} publishes port ${p.published ?? "?"} (${p.host_ip ?? "all interfaces"}): only the local profile's web-local may, on 127.0.0.1`,
        );
    }
  }

  if (config.networks?.internal?.internal !== true)
    bad("the internal network must be declared internal: true");
  for (const n of ["tailscale", "web", "web-local"]) {
    if (services[n] && !("internal" in (services[n].networks ?? {})))
      bad(`service ${n} must join the internal network`);
  }

  const ts = services.tailscale;
  if (ts) {
    if (ts.environment?.TS_USERSPACE !== "true")
      bad("service tailscale must run in userspace mode (TS_USERSPACE=true)");
    if (!ts.environment?.TS_SERVE_CONFIG)
      bad("service tailscale needs TS_SERVE_CONFIG");
    if (ts.environment?.TS_AUTHKEY && !/^$/.test(ts.environment.TS_AUTHKEY))
      bad(
        "service tailscale was rendered with a TS_AUTHKEY value: it must come from the host .env only",
      );
  }
  const api = services.api;
  if (api) {
    if (api.environment?.NODE_ENV !== "production")
      bad("service api must set NODE_ENV=production");
    if (!api.environment?.API_TOKEN) bad("service api must require API_TOKEN");
  }
  const jobs = services.jobs;
  if (jobs) {
    if (jobs.environment?.PG_DUMP_MODE !== "local")
      bad("service jobs must set PG_DUMP_MODE=local (it has no Docker)");
    if (jobs.environment?.BACKUP_DIR !== "/backups")
      bad("service jobs must write backups to /backups");
    if (jobs.restart !== "no")
      bad("service jobs must not restart (a scheduler starts it)");
  }
  return problems;
}

const SECRET_PATTERNS = [
  [/tskey-[A-Za-z0-9-]{12,}/, "a Tailscale key"],
  [
    /access-(sandbox|production|development)-[0-9a-f-]{8,}/i,
    "a Plaid access token",
  ],
  [
    /discord(app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]{20,}/,
    "a Discord webhook",
  ],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "a private key"],
  [/"refresh_token"\s*:/i, "an OAuth refresh token (an rclone config?)"],
  [/"access_token"\s*:/i, "an OAuth access token (an rclone config?)"],
  [/\b1\/\/0[0-9A-Za-z_-]{20,}/, "a Google refresh token"],
  [/GOCSPX-[A-Za-z0-9_-]{10,}/, "a Google OAuth client secret"],
  [
    /\b[0-9]{6,}-[a-z0-9]{20,}\.apps\.googleusercontent\.com/,
    "a Google OAuth client id",
  ],
  [
    /^\s*(secret_access_key|access_key_id|application_key)\s*=\s*\S+/im,
    "a storage access key (an rclone config?)",
  ],
  [/^\s*type\s*=\s*(drive|s3|b2)\s*$/im, "an rclone remote definition"],
  [
    /postgres(ql)?:\/\/(?!USER:PASSWORD@)[^\s:@/]+:[^\s@]{3,}@/,
    "a database URL with a password",
  ],
  [/\b[A-Za-z0-9+/]{43}=(?![A-Za-z0-9+/=])/, "a base64 32-byte key"],
];
const FUNNEL = [
  /allowfunnel["']?\s*:\s*(\{[^}]*\btrue\b|true)/i,
  /tailscale\s+funnel/i,
  /--funnel\b/i,
  /\bTS_FUNNEL/i,
];
const PLACEHOLDER =
  /^(|REPLACE_[A-Z0-9_]+|postgres:\/\/USER:PASSWORD@HOST\.example\/DBNAME\?sslmode=verify-full)$/;
const MUST_BE_EMPTY_OR_PLACEHOLDER =
  /^(TS_AUTHKEY|TOKEN_ENCRYPTION_KEY|BACKUP_ENCRYPTION_KEY|API_TOKEN|DATABASE_URL|PLAID_[A-Z_]+|DISCORD_[A-Z_0-9]+)$/;

/** Problems in the text of the deployment files: { path: text }. */
export function checkFiles(files) {
  const problems = [];
  for (const [path, text] of Object.entries(files)) {
    const bad = (t) => problems.push(`${path}: ${t}`);
    for (const [re, what] of SECRET_PATTERNS)
      if (re.test(text)) bad(`looks like it contains ${what}`);
    for (const re of FUNNEL)
      if (re.test(text))
        bad(
          "enables Tailscale Funnel, which would put the dashboard on the public internet",
        );
    if (/DEV_ALLOW_EMPTY_TOKEN/.test(text))
      bad(
        "mentions DEV_ALLOW_EMPTY_TOKEN, a development-only setting that must never be in a deployment file",
      );
    if (/docker\.sock/.test(text))
      bad("mentions the Docker socket, which must never be mounted");
    if (/^\s*privileged\s*:\s*true/m.test(text)) bad("sets privileged: true");
    if (/\.ya?ml$/.test(path) && /^\s*env_file\s*:/m.test(text))
      bad("uses env_file (each service lists the variables it needs instead)");
    if (/docker-compose[^/]*\.ya?ml$/.test(path)) {
      for (const line of text.split(/\r?\n/)) {
        if (/^\s*image\s*:/.test(line) && !/\$\{[A-Z_]+:-/.test(line))
          bad(
            `image names must be configurable (\${NAME:-default}): ${line.trim()}`,
          );
      }
    }
    if (/\.env\.example$/.test(path)) {
      for (const line of text.split(/\r?\n/)) {
        const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
        if (
          m &&
          MUST_BE_EMPTY_OR_PLACEHOLDER.test(m[1]) &&
          !PLACEHOLDER.test(m[2])
        )
          bad(`${m[1]} must be empty or a placeholder`);
      }
    }
  }
  return problems;
}

function textFiles(dir) {
  const out = {};
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const full = join(d, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (!/\.(png|ico|jpg)$/.test(name) && name !== ".env")
        out[relative(ROOT, full).replaceAll("\\", "/")] = readFileSync(
          full,
          "utf8",
        );
    }
  };
  walk(dir);
  return out;
}

function render(profile, extraFiles = []) {
  const args = [
    "compose",
    "--env-file",
    join(DEPLOY, ".env.example"),
    "-f",
    join(DEPLOY, "docker-compose.yml"),
  ];
  for (const f of extraFiles) args.push("-f", join(DEPLOY, f));
  args.push("--profile", profile, "config", "--format", "json");
  return JSON.parse(
    execFileSync("docker", args, {
      encoding: "utf8",
      env: { ...process.env, BACKUPS_HOST_DIR: "/data/backups" },
    }),
  );
}

export function main() {
  const problems = [];
  // The text scan first: it needs no Docker, and it names a problem (an
  // env_file, a Funnel line) even when the file then fails to render.
  problems.push(...checkFiles(textFiles(DEPLOY)));
  if (!existsSync(join(DEPLOY, "docker-compose.yml"))) {
    problems.push("deploy/docker-compose.yml is missing");
  }
  const TS_BIND = { service: "tailscale", target: "/config", readOnly: true };
  const renders = [
    ["profile tailnet", "tailnet", [], { allowBind: [TS_BIND] }],
    [
      "profile local",
      "local",
      [],
      { allowPublished: [{ service: "web-local" }] },
    ],
    ["profile jobs", "jobs", [], {}],
    [
      "profile jobs + backups-bind",
      "jobs",
      ["docker-compose.backups-bind.yml"],
      { allowBind: [{ service: "jobs", target: "/backups" }] },
    ],
  ];
  for (const [label, profile, extra, options] of renders) {
    let config;
    try {
      config = render(profile, extra);
    } catch {
      problems.push(
        `${label}: docker compose could not render the configuration`,
      );
      continue;
    }
    problems.push(...checkRendered(label, config, options));
  }
  for (const p of problems) console.log(`::error::${p}`);
  if (problems.length) process.exit(1);
  console.log(
    "Compose check passed: tailnet, local, jobs, and the backups override.",
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main();
