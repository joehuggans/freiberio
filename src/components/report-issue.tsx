/**
 * @file Offer a public issue link with static prompts. Keep private workspace details
 * out of the generated URL.
 */

"use client";

import { useLanguage } from "@/components/language-provider";

import { ExternalLink, Github } from "lucide-react";
import { Dialog } from "./dialog";

const issuesUrl = "https://github.com/joehuggans/freiberio/issues";

export function ReportIssueDialog({ onClose }: { onClose: () => void }) {
  const { t } = useLanguage();
  // Only static prompts go to GitHub; never include workspace data or the page URL.
  const reportBody = [
    `<!-- ${t("Reports are public. Use fictional examples and redact screenshots. Do not include personal or client data, billing or bank details, passwords, tokens or security vulnerabilities.")} -->`,
    `## ${t("What happened?")}`,
    "",
    `## ${t("What did you expect to happen?")}`,
    "",
    `## ${t("Steps to reproduce")}`,
    "1.\n2.\n3.",
    `## ${t("Browser and device")}`,
    t("Browser and version:"),
    t("Device and operating system:"),
    `## ${t("Screenshots (optional)")}`,
    `<!-- ${t("Only attach redacted screenshots or examples using fictional data.")} -->`,
  ].join("\n\n");
  const newIssueUrl = `${issuesUrl}/new?${new URLSearchParams({ body: reportBody })}`;
  return (
    <Dialog title={t("Report an issue")} onClose={onClose}>
      <div className="issue-report-content">
        <p>
          {t(
            "Report bugs on GitHub so we can track them and follow up. A GitHub account is required.",
          )}
        </p>
        <div className="issue-report-privacy">
          <strong>{t("Reports are public.")}</strong>
          <p>
            {t(
              "Keep personal, client and billing details out of reports and screenshots. Use fictional examples. Don’t post passwords, tokens or security vulnerabilities.",
            )}
          </p>
        </div>
        <p>
          {t(
            "Describe what happened, what you expected and how to reproduce it.",
          )}
        </p>
        <a
          className="issue-report-link"
          href={issuesUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t("View existing issues on GitHub (opens in a new tab)")}
        >
          {t("View existing issues")}{" "}
          <ExternalLink size={15} aria-hidden="true" />
        </a>
      </div>
      <footer className="modal-footer issue-report-actions">
        <button className="button secondary" type="button" onClick={onClose}>
          {t("Cancel")}
        </button>
        <a
          className="button primary"
          href={newIssueUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t("Report on GitHub (opens in a new tab)")}
        >
          <Github size={17} aria-hidden="true" />
          {t("Report on GitHub")}
          <ExternalLink size={15} aria-hidden="true" />
        </a>
      </footer>
    </Dialog>
  );
}
