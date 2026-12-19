// Tests for compose-check.mjs. Run: node --test .github/scripts/compose-check.test.mjs
// Broken configs are built from a good one, so each test proves one rule.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkFiles, checkRendered } from "./compose-check.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const hardened = {
  security_opt: ["no-new-privileges:true"],
  cap_drop: ["ALL"],
  mem_limit: "1",
  restart: "unless-stopped",
  read_only: true,
  image: "x",
};
const good = () => ({
  networks: { internal: { internal: true }, egress: {} },
  services: {
    api: {
      ...hardened,
      environment: {
        NODE_ENV: "production",
        API_TOKEN: "t",
        DATABASE_URL: "d",
      },
      networks: { internal: null, egress: null },
    },
    web: { ...hardened, networks: { internal: null } },
    tailscale: {
      ...hardened,
      read_only: undefined,
      environment: {
        TS_USERSPACE: "true",
        TS_SERVE_CONFIG: "/c",
        TS_AUTHKEY: "",
      },
      networks: { internal: null, egress: null },
      volumes: [
        { type: "bind", source: "/x", target: "/config", read_only: true },
      ],
    },
    jobs: {
      ...hardened,
      restart: "no",
      environment: {
        PG_DUMP_MODE: "local",
        BACKUP_DIR: "/backups",
        PLAID_SECRET: "",
      },
      networks: { egress: null },
    },
  },
});
const OPTS = {
  allowBind: [{ service: "tailscale", target: "/config", readOnly: true }],
};
const run = (mutate, opts = OPTS) => {
  const c = good();
  mutate(c);
  return checkRendered("t", c, opts);
};
const has = (problems, needle) =>
  assert.ok(
    problems.some((p) => p.includes(needle)),
    `expected "${needle}" in ${JSON.stringify(problems)}`,
  );

test("a good config has no problems", () =>
  assert.deepEqual(
    run(() => {}),
    [],
  ));

test("rendered rules", async (t) => {
  const cases = [
    [
      "a published port",
      (c) => (c.services.web.ports = [{ published: "80", host_ip: undefined }]),
      "publishes port",
    ],
    [
      "a port on 0.0.0.0",
      (c) =>
        (c.services.api.ports = [{ published: "3000", host_ip: "0.0.0.0" }]),
      "publishes port",
    ],
    [
      "the Docker socket",
      (c) =>
        (c.services.api.volumes = [
          { type: "bind", source: "/var/run/docker.sock", target: "/s" },
        ]),
      "Docker socket",
    ],
    ["privileged", (c) => (c.services.api.privileged = true), "privileged"],
    ["no cap_drop", (c) => delete c.services.web.cap_drop, "cap_drop"],
    [
      "cap_drop without ALL",
      (c) => (c.services.web.cap_drop = ["NET_RAW"]),
      "cap_drop",
    ],
    [
      "cap_add",
      (c) => (c.services.web.cap_add = ["NET_ADMIN"]),
      "add capabilities",
    ],
    [
      "no no-new-privileges",
      (c) => delete c.services.api.security_opt,
      "no-new-privileges",
    ],
    ["host network", (c) => (c.services.web.network_mode = "host"), "host"],
    [
      "a device",
      (c) => (c.services.tailscale.devices = ["/dev/net/tun"]),
      "devices",
    ],
    ["root user", (c) => (c.services.api.user = "root"), "root"],
    ["a writable api", (c) => (c.services.api.read_only = false), "read-only"],
    ["no memory limit", (c) => delete c.services.api.mem_limit, "memory limit"],
    [
      "the rclone login volume in the api",
      (c) =>
        (c.services.api.volumes = [
          { type: "volume", source: "rclone_config", target: "/rclone" },
        ]),
      "only jobs may",
    ],
    [
      "the backups volume in the web service",
      (c) =>
        (c.services.web.volumes = [
          { type: "volume", source: "backups", target: "/b" },
        ]),
      "only jobs may",
    ],
    [
      "a stray bind mount",
      (c) =>
        (c.services.api.volumes = [
          { type: "bind", source: "/h", target: "/data" },
        ]),
      "bind mount",
    ],
    [
      "a writable tailscale config mount",
      (c) => (c.services.tailscale.volumes[0].read_only = false),
      "bind mount",
    ],
    [
      "web with a route out",
      (c) => (c.services.web.networks = { internal: null, egress: null }),
      "internal network only",
    ],
    [
      "internal not internal",
      (c) => (c.networks.internal.internal = false),
      "internal: true",
    ],
    ["a secret in the api", null, null],
    [
      "the dev empty-token bypass passed to the api",
      (c) => (c.services.api.environment.DEV_ALLOW_EMPTY_TOKEN = "true"),
      "DEV_ALLOW_EMPTY_TOKEN",
    ],
    [
      "the dev empty-token bypass passed to any other service",
      (c) => (c.services.web.environment = { DEV_ALLOW_EMPTY_TOKEN: "true" }),
      "DEV_ALLOW_EMPTY_TOKEN",
    ],
    [
      "jobs-only variable in the api",
      (c) => (c.services.api.environment.TOKEN_ENCRYPTION_KEY = "x"),
      "only jobs",
    ],
    [
      "plaid in tailscale",
      (c) => (c.services.tailscale.environment.PLAID_SECRET = "x"),
      "only jobs",
    ],
    [
      "a tailscale key rendered",
      (c) => (c.services.tailscale.environment.TS_AUTHKEY = "tskey-auth-x"),
      "TS_AUTHKEY",
    ],
    [
      "no userspace",
      (c) => (c.services.tailscale.environment.TS_USERSPACE = "false"),
      "userspace",
    ],
    [
      "api not production",
      (c) => (c.services.api.environment.NODE_ENV = "development"),
      "production",
    ],
    [
      "jobs using docker pg_dump",
      (c) => (c.services.jobs.environment.PG_DUMP_MODE = "docker"),
      "PG_DUMP_MODE",
    ],
    [
      "jobs restarting",
      (c) => (c.services.jobs.restart = "unless-stopped"),
      "must not restart",
    ],
  ].filter(([, m]) => m);
  for (const [name, mutate, needle] of cases) {
    await t.test(name, () => has(run(mutate), needle));
  }
  await t.test("a bind mount passes only where allowed", () => {
    const add = (c) =>
      (c.services.jobs.volumes = [
        { type: "bind", source: "/h", target: "/backups" },
      ]);
    has(run(add), "bind mount");
    assert.deepEqual(
      run(add, {
        allowBind: [...OPTS.allowBind, { service: "jobs", target: "/backups" }],
      }),
      [],
    );
  });
  await t.test(
    "a local port passes only on 127.0.0.1 for the allowed service",
    () => {
      const add = (host) => (c) =>
        (c.services.web.ports = [{ published: "8080", host_ip: host }]);
      const allow = { ...OPTS, allowPublished: [{ service: "web" }] };
      assert.deepEqual(run(add("127.0.0.1"), allow), []);
      has(run(add("0.0.0.0"), allow), "publishes port");
      has(run(add("127.0.0.1")), "publishes port");
    },
  );
});

test("Funnel is refused in every spelling", async (t) => {
  const bad = [
    '{"AllowFunnel": {"host:443": true}}',
    '{ "AllowFunnel": true }',
    '"AllowFunnel":{"a.ts.net:443":  true}',
    "allowfunnel: true",
    "command: tailscale funnel 443",
    "TS_EXTRA_ARGS: --funnel",
  ];
  for (const text of bad)
    await t.test(text, () =>
      has(checkFiles({ "deploy/x.json": text }), "Funnel"),
    );
  await t.test("an explicit false is not an error", () =>
    assert.deepEqual(
      checkFiles({ "deploy/x.json": '{"AllowFunnel": {"host:443": false}}' }),
      [],
    ),
  );
});

test("file rules", async (t) => {
  const cases = [
    [
      "a Tailscale key",
      "deploy/a.md",
      "key tskey-auth-k1AbCdEf234-ABCDEFGHIJKLMNOP",
      "Tailscale key",
    ],
    [
      "a database URL with a password",
      "deploy/a.md",
      "postgres://someone:hunter2x@db.example.com/x",
      "database URL",
    ],
    [
      "a base64 32-byte key",
      "deploy/a.md",
      "KEY=" + "A".repeat(43) + "=",
      "base64",
    ],
    [
      "a Discord webhook",
      "deploy/a.md",
      "https://discord.com/api/webhooks/123456789/" + "a".repeat(30),
      "Discord",
    ],
    [
      "a Plaid access token",
      "deploy/a.md",
      "access-production-1234abcd-1234",
      "Plaid",
    ],
    [
      "a private key",
      "deploy/a.md",
      "-----BEGIN PRIVATE KEY-----",
      "private key",
    ],
    [
      "an rclone refresh token",
      "deploy/a.md",
      'token = {"access_token":"x","refresh_token":"y"}',
      "OAuth",
    ],
    [
      "a Google refresh token",
      "deploy/a.md",
      "t=" + "1/" + "/0" + "g".repeat(30),
      "Google refresh token",
    ],
    [
      "a Google client secret",
      "deploy/a.md",
      "s=" + "GOC" + "SPX-" + "a".repeat(24),
      "Google OAuth client secret",
    ],
    [
      "a Google client id",
      "deploy/a.md",
      "id=" + "1234567890-" + "a".repeat(28) + ".apps.googleusercontent.com",
      "Google OAuth client id",
    ],
    [
      "a storage secret key",
      "deploy/a.conf",
      "secret_access_key = " + "k".repeat(20),
      "storage access key",
    ],
    [
      "an rclone remote",
      "deploy/a.conf",
      "[store]\ntype = drive\n",
      "rclone remote",
    ],
    [
      "the dev bypass named in a deploy file",
      "deploy/.env.example",
      "# DEV_ALLOW_EMPTY_TOKEN=true",
      "DEV_ALLOW_EMPTY_TOKEN",
    ],
    [
      "the socket in text",
      "deploy/a.yml",
      "- /var/run/docker.sock:/s",
      "Docker socket",
    ],
    ["privileged: true", "deploy/a.yml", "    privileged: true", "privileged"],
    ["env_file", "deploy/docker-compose.yml", "    env_file: .env", "env_file"],
    [
      "a fixed image name",
      "deploy/docker-compose.yml",
      "    image: nginx:latest",
      "configurable",
    ],
    [
      "a real value in the example",
      "deploy/.env.example",
      "API_TOKEN=abcdefghijklmnop",
      "API_TOKEN",
    ],
    [
      "a real auth key in the example",
      "deploy/.env.example",
      "TS_AUTHKEY=some-key-value",
      "TS_AUTHKEY",
    ],
  ];
  for (const [name, path, text, needle] of cases)
    await t.test(name, () => has(checkFiles({ [path]: text }), needle));
  await t.test("placeholders pass", () =>
    assert.deepEqual(
      checkFiles({
        "deploy/.env.example":
          "API_TOKEN=REPLACE_WITH_X\nTS_AUTHKEY=\nDATABASE_URL=postgres://USER:PASSWORD@HOST.example/DBNAME?sslmode=verify-full\n",
      }),
      [],
    ),
  );
});

test("the real deployment files pass", () => {
  const out = execFileSync("node", [join(HERE, "compose-check.mjs")], {
    encoding: "utf8",
  });
  assert.match(out, /Compose check passed/);
});
