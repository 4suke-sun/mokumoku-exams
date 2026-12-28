/**
 * 走っている検査役の印。検査役が走っている間に、検査の入力を書き出し直したり片づけたりすると、検査役が別の入力を読むので、機械で止める。
 * 印は、サブエージェントの開始と終了のフック(scripts/inspection-running-hook.ts)が、検査役 1 つにつき 1 ファイルで付け外しする
 * (同時に走る検査役どうしが、同じファイルを書き合わない)。
 * 終了のフックが動かずに終わったとき(強制終了など)に残る印は、期限で無効になる。待たずに外すのは `prepare-inspection.ts --release`。
 */
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** 印の置き場(作業ツリーごと)。入力の置き場(.drafts/inspect)は書き出しのたびに消すので、別に置く。 */
export const RUNNING_DIR = ".drafts/inspect-running";
/** 印の期限。これより古い印は、終了のフックが動かなかったものとみなす。 */
export const RUNNING_TTL_MS = 30 * 60 * 1000;
/** 検査の入力を読む役。.claude/settings.json のフックの matcher と同じ(テストで確かめる)。 */
export const INSPECTOR_ROLES = ["inspector", "inspector-deep"];

const AGENT_ID = /^[A-Za-z0-9_-]{1,128}$/;

export interface SubagentEvent {
  hook_event_name?: string;
  agent_id?: string;
  agent_type?: string;
}

/** 開始なら印を付け、終了なら外す。検査役でない役と、知らない出来事は、何もしない。 */
export function applySubagentEvent(event: SubagentEvent, root: string): void {
  if (!INSPECTOR_ROLES.includes(event.agent_type ?? "")) return;
  if (!AGENT_ID.test(event.agent_id ?? "")) throw new Error("agent_id の形が違う");
  const path = join(root, RUNNING_DIR, event.agent_id as string);
  if (event.hook_event_name === "SubagentStart") {
    mkdirSync(join(root, RUNNING_DIR), { recursive: true });
    writeFileSync(path, `${event.agent_type}\n`);
  } else if (event.hook_event_name === "SubagentStop") {
    rmSync(path, { force: true });
  }
}

/** 期限の内の印の数。 */
export function runningInspectors(root: string, now: number): number {
  let names: string[];
  try {
    names = readdirSync(join(root, RUNNING_DIR));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw error;
  }
  return names.filter((name) => {
    // 数えている間に終わった検査役の印は、もうない
    const stat = statSync(join(root, RUNNING_DIR, name), { throwIfNoEntry: false });
    return stat !== undefined && now - stat.mtimeMs < RUNNING_TTL_MS;
  }).length;
}

export function releaseInspectors(root: string): void {
  rmSync(join(root, RUNNING_DIR), { recursive: true, force: true });
}
