import {
  decodeKey,
  encodeKey,
  enrollLink,
  type LoopState,
  normalizeRecoveryCode,
  type Person,
  type Phase,
  type Post,
  parseEnrollLink,
  parseVerifyLink,
  requestCode,
  ServerEvents,
  type SpaceInfo,
  SyncLoop,
  type SyncResult,
  webLock,
  writable,
} from "@peanuts/sync";
import { action, observable } from "mobx";
import {
  addEnrollment,
  canSync,
  confirmRecovery,
  discardData,
  enrollByLink,
  enrollByRecovery,
  type IdentityStatus,
  identityStatus,
  pairDevice,
  pendingRecovery,
} from "@/models/identity";
import { notePersonal, type Session } from "@/models/session";

export type SyncPhase = Phase | "local" | "wrong-person";

/** The code and secret of an enrollment link (docs/sync.md §8.5) */
export type EnrollLink = NonNullable<ReturnType<typeof parseEnrollLink>>;

/** Links the page opened with (docs/sync.md §8.4, §8.5) */
export interface PageLinks {
  enroll?: EnrollLink;
  /** The public key of a verify link */
  verify?: string;
}

/** Takes an enrollment or verify link out of the address, before the router reads it */
export function takeLinks(): PageLinks {
  const enroll = parseEnrollLink(location.hash);
  const verify = parseVerifyLink(location.hash);
  if (enroll || verify) history.replaceState(null, "", `${location.pathname}${location.search}`);
  return { enroll, verify: verify && encodeKey(verify) };
}

/** The public key of a scanned or pasted verify link */
export function verifyKeyOf(link: string): string | undefined {
  const at = link.indexOf("#");
  const publicKey = at >= 0 ? parseVerifyLink(link.slice(at).trim()) : undefined;
  return publicKey && encodeKey(publicKey);
}

/** This app's address, for links to it */
export const pageAddress = () => `${location.origin}${location.pathname}`;

export function deviceName() {
  const ua = navigator.userAgent;
  const os =
    ["iPhone", "iPad", "Android", "Mac", "Windows", "Linux"].find((n) => ua.includes(n)) ??
    "Browser";
  return `${os}, web`;
}

interface SyncOptions {
  /** Of the database, lock and channels */
  name: string;
  post: Post;
  links: PageLinks;
  /** A sync went through */
  onSynced?: () => void;
}

/**
 * Syncs this device on launch, on foreground, after edits and on events (docs/sync.md §5), and
 * holds what needs the user: pairing, the recovery key, enrolling and lost access
 */
export class DeviceSync {
  @observable accessor phase: SyncPhase = "local";
  /** Error code when `stopped` or `offline` */
  @observable accessor error: string | undefined = undefined;
  @observable accessor paired: Person | undefined = undefined;
  /** Whose data this device holds */
  @observable accessor owner: Person | undefined = undefined;
  @observable accessor identity: IdentityStatus = "unknown";
  /** The recovery key, until the user confirms they stored it */
  @observable accessor recovery: string | undefined = undefined;
  /** Spaces the server lists as writable; undefined before the first sync */
  @observable accessor writable: string[] | undefined = undefined;
  /** Spaces to which access was lost after a restore: delete them here? */
  @observable accessor lost: SpaceInfo[] | undefined = undefined;
  /** The enrollment link this page opened with didn't work */
  @observable accessor linkFailed = false;
  /** The public key of a person to verify, from a verify link or a scan */
  @observable accessor verifying: string | undefined = undefined;

  private loop: SyncLoop;
  private events: ServerEvents;
  private channel: BroadcastChannel | undefined;
  private cursors: Record<string, number> = {};
  private news = new Map<string, number>();
  private answer: ((discard: boolean) => void) | undefined;
  /** Until it enrolled this device, or failed */
  private enrollLink: EnrollLink | undefined;
  private linkPairing: Promise<string | null> | undefined;
  private stops: (() => void)[] = [];

  constructor(
    private session: Session,
    private options: SyncOptions
  ) {
    this.verifying = options.links.verify;
    this.enrollLink = options.links.enroll;
    this.loop = new SyncLoop({
      sync: () => this.attempt(),
      onState: (state) => void this.onState(state),
    });
    this.events = new ServerEvents({
      onSync: () => void this.loop.request(),
      onSeq: (space, seq) => {
        this.news.set(space, seq);
        if (this.phase === "idle") this.catchUp();
      },
    });
  }

  async start() {
    const channel = new BroadcastChannel(`${this.options.name}:sync`);
    channel.onmessage = ({ data }) => {
      if (data === "reload") location.reload();
      if (data === "changed") void this.refresh().then(() => this.syncNow());
    };
    this.channel = channel;
    const visibility = () => {
      if (document.visibilityState === "hidden") this.events.close();
      else void this.syncNow();
    };
    const online = () => void this.syncNow();
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("online", online);
    this.stops.push(
      () => document.removeEventListener("visibilitychange", visibility),
      () => window.removeEventListener("online", online),
      () => channel.close()
    );
    await this.refresh();
    const link = this.enrollLink;
    if (link && !this.paired) {
      // Its code works once
      this.linkPairing ??= this.pair(link.code, deviceName());
      const error = await this.linkPairing;
      if (error) this.set({ linkFailed: true, error });
      return;
    }
    if (this.paired) await this.loop.request();
  }

  stop() {
    this.loop.stop();
    this.events.close();
    for (const stop of this.stops.splice(0)) stop();
    this.channel = undefined;
  }

  /** Syncs what an edit wrote */
  edited() {
    if (this.paired) void this.loop.request();
  }

  /** Syncs now, retrying with short delays again */
  async syncNow() {
    if (this.paired) await this.loop.fresh();
  }

  /** Pairs this browser; gives an error code, or null */
  async pair(code: string, device: string): Promise<string | null> {
    const { storage } = this.session;
    // Not during a sync, which would run with the old pairing
    const result = await webLock(this.options.name)(() =>
      pairDevice(storage, this.options.post, code, device, "web")
    );
    if ("error" in result) return result.error;
    void navigator.storage?.persist?.();
    this.channel?.postMessage("changed");
    await this.refresh();
    void this.loop.fresh();
    return null;
  }

  /** Enrolls with a typed recovery key, then reloads; false if it isn't the key */
  async enrollWithRecovery(input: string): Promise<boolean> {
    const code = normalizeRecoveryCode(input);
    if (!code || !(await enrollByRecovery(this.session, code, Date.now()))) return false;
    this.reloadAll();
    return true;
  }

  async confirmRecovery() {
    await confirmRecovery(this.session.storage);
    this.set({ recovery: undefined });
    this.channel?.postMessage("changed");
  }

  /** A link that enrolls another device for 10 minutes, or an error code */
  async addDevice(): Promise<{ link: string; expires: number } | { error: string }> {
    const answer = await requestCode(this.options.post);
    if ("error" in answer) return answer;
    const secret = await addEnrollment(this.session, Date.now());
    if (!secret) return { error: "no_identity" };
    // The new device must find it
    await this.loop.request();
    if (this.loop.state.phase !== "idle") return { error: this.loop.state.error ?? "network" };
    return { link: enrollLink(pageAddress(), answer.code, secret), expires: answer.expires };
  }

  /** Asks to verify a person; false if `publicKey` isn't one */
  @action
  offerVerify(publicKey: string | undefined) {
    this.verifying = publicKey && decodeKey(publicKey) ? publicKey : undefined;
    return this.verifying !== undefined;
  }

  /** Discards the data of the person this device held, for the one it's paired as */
  async discard() {
    await webLock(this.options.name)(() => discardData(this.session.storage));
    this.reloadAll();
  }

  /** For `confirmDiscard`: asks the user */
  ask(spaces: SpaceInfo[]): Promise<boolean> {
    this.answer?.(false);
    return new Promise((resolve) => {
      this.answer = resolve;
      this.set({ lost: spaces });
    });
  }

  answerLost(discard: boolean) {
    this.answer?.(discard);
    this.answer = undefined;
    this.set({ lost: undefined });
  }

  private async attempt(): Promise<SyncResult> {
    if (!canSync(await this.session.client.meta())) return { ok: false, error: "wrong_person" };
    return this.session.client.sync();
  }

  private async onState(state: LoopState) {
    const wrong = state.phase === "stopped" && state.error === "wrong_person";
    this.set({ phase: wrong ? "wrong-person" : state.phase, error: state.error });
    if (state.phase === "syncing") return;
    await this.refresh();
    this.connect();
    if (state.phase !== "idle") return;
    this.catchUp();
    this.options.onSynced?.();
    const link = this.enrollLink;
    if (link && this.identity === "other") {
      this.enrollLink = undefined;
      if (await enrollByLink(this.session, link.secret, Date.now())) this.reloadAll();
      else this.set({ linkFailed: true });
    }
  }

  /** Syncs if an event told of cells past a cursor */
  private catchUp() {
    const behind = [...this.news].some(([space, seq]) => seq > (this.cursors[space] ?? 0));
    this.news.clear();
    if (behind) void this.loop.request();
  }

  /** Listens to events while the page is visible and the server answers */
  private connect() {
    const live =
      document.visibilityState === "visible" && (this.phase === "idle" || this.phase === "syncing");
    if (live) this.events.connect();
    else if (this.phase !== "offline") this.events.close();
  }

  private async refresh() {
    const meta = await this.session.client.meta();
    notePersonal(this.session, meta);
    this.cursors = meta.cursors;
    const recovery = await pendingRecovery(this.session);
    this.set({
      paired: meta.paired,
      owner: meta.owner,
      identity: identityStatus(this.session, meta),
      recovery,
      writable: meta.database ? writable(meta) : undefined,
      phase: !meta.paired ? "local" : this.phase === "local" ? "idle" : this.phase,
    });
  }

  private reloadAll() {
    this.channel?.postMessage("reload");
    location.reload();
  }

  @action
  private set(part: Partial<DeviceSync>) {
    Object.assign(this, part);
  }
}
