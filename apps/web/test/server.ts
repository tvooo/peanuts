/// <reference types="node" />
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { httpPost, MemoryStorage, type Post } from "@peanuts/sync";
import { pairDevice } from "@/models/identity";
import { openSession, type Session } from "@/models/session";

const binary =
  process.env.PEANUTS_SERVER ??
  new URL("../../../server/bin/peanuts-server", import.meta.url).pathname;

/** The real server on a temporary database */
export class Server {
  readonly dir = mkdtempSync(join(tmpdir(), "peanuts-"));
  private process?: ChildProcess;
  url = "";

  cli(...args: string[]): string {
    const r = spawnSync(binary, ["-db", join(this.dir, "db"), ...args], { encoding: "utf8" });
    if (r.status !== 0) throw new Error(`${args.join(" ")}: ${r.stderr}${r.error ?? ""}`);
    return r.stdout.trim();
  }

  /** Adds a person, and gives their personal space */
  person(name: string) {
    return this.cli("people", "add", name).match(/s_\w+/)?.[0] as string;
  }

  backup() {
    const file = join(this.dir, `backup-${Date.now()}`);
    this.cli("backup", file);
    return file;
  }

  async start() {
    const p = spawn(binary, ["-db", join(this.dir, "db"), "serve", "-addr", "127.0.0.1:0"]);
    this.process = p;
    let log = "";
    this.url = await new Promise((resolve, reject) => {
      p.stderr.on("data", (chunk) => {
        log += chunk;
        const m = log.match(/listening on (\S+)/);
        if (m) resolve(`http://${m[1]}`);
      });
      p.on("exit", () => reject(new Error(`server stopped: ${log}`)));
      p.on("error", reject);
    });
  }

  async stop() {
    const p = this.process;
    if (!p || p.exitCode !== null) return;
    const exited = new Promise((resolve) => p.on("exit", resolve));
    p.kill("SIGTERM");
    await exited;
  }
}

/** A native client with its own storage, as a device holds it */
export class TestDevice {
  readonly storage = new MemoryStorage();
  session!: Session;
  token?: string;
  online = true;
  skew = 0;
  /** What `confirmDiscard` answers */
  discard = false;
  asked: string[] = [];
  /** Error codes of refused syncs */
  rejections: string[] = [];

  constructor(
    readonly server: Server,
    readonly name: string
  ) {}

  /** Posts to the server where it now listens */
  post: Post = (path, body) => {
    if (!this.online) return Promise.reject(new Error("offline"));
    return httpPost(this.server.url, this.token)(path, body);
  };

  /** Opens the session, as a launch does */
  async open() {
    this.session = await openSession(this.storage, {
      transport: async (request) => {
        const { status, body } = await this.post("/sync", request);
        if (status !== 200) this.rejections.push(String(body.error));
        return { status, body: body as never };
      },
      registerSpace: (id) => this.post("/spaces", { id }),
      now: () => Date.now() + this.skew,
      confirmDiscard: async (spaces) => {
        this.asked.push(...spaces.map((s) => s.id));
        return this.discard;
      },
    });
    return this;
  }

  async pair(person: string, code = this.server.cli("codes", person)) {
    const paired = await pairDevice(this.storage, this.post, code, this.name, "native");
    if ("error" in paired) throw new Error(paired.error);
    this.token = paired.token;
    return paired;
  }

  get client() {
    return this.session.client;
  }

  sync() {
    return this.client.sync();
  }
}
