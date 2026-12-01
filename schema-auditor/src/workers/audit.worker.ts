import { auditRecords } from "../domain/auditor";
import { parseInput } from "../domain/parsers";
import { loadSchemaRegistry } from "../domain/schemaRegistry";
import type { AuditResult } from "../domain/types";

import { readChat } from "../localChats";

export type AuditResponse = { result: AuditResult } | { error: string };
export interface AuditRequest {
  token: string;
  id: number;
  basePath: string;
}

self.onmessage = async ({ data }: MessageEvent<AuditRequest>) => {
  let response: AuditResponse;
  try {
    const [, raw] = await Promise.all([loadSchemaRegistry({ basePath: data.basePath }), readChat(data.token, data.id)]);
    const parsed = parseInput(raw, "jsonl");
    response = { result: auditRecords(parsed.records, { parseIssues: parsed.parseIssues }) };
  } catch (err) {
    response = { error: err instanceof Error ? err.message : String(err) };
  }
  self.postMessage(response);
};
