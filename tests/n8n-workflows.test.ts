import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const WORKFLOWS_DIR = path.resolve(__dirname, "..", "n8n", "workflows");

describe("Exported n8n workflows", () => {
  const files = [
    "01_request_notification.json",
    "02_overdue_reminders.json",
    "03_error_handler.json",
  ];

  it("parses all workflows with retries, error handlers, and zero hardcoded secrets", () => {
    for (const file of files) {
      const raw = fs.readFileSync(path.join(WORKFLOWS_DIR, file), "utf8");
      const parsed = JSON.parse(raw) as {
        name: string;
        nodes: Array<{
          type: string;
          retryOnFail?: boolean;
          maxTries?: number;
        }>;
        settings?: { errorWorkflow?: string };
      };

      expect(parsed.name).toBeTruthy();
      expect(Array.isArray(parsed.nodes)).toBe(true);
      expect(raw).not.toMatch(/sk_test_|pk_test_|secret-32-bytes|webhook_secret_value/i);

      const httpNodes = parsed.nodes.filter((n) => n.type === "n8n-nodes-base.httpRequest");
      expect(httpNodes.length).toBeGreaterThan(0);
      for (const node of httpNodes) {
        expect(node.retryOnFail).toBe(true);
        expect(node.maxTries).toBeGreaterThanOrEqual(3);
      }

      if (file !== "03_error_handler.json") {
        expect(parsed.settings?.errorWorkflow).toBe("lendloop-error-handler");
      }
    }
  });
});
