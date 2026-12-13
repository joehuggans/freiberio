"use client";

import { ExternalLink, Github } from "lucide-react";
import { Dialog } from "./dialog";

const issuesUrl = "https://github.com/joehuggans/freiberio/issues";
const reportBody = `<!-- Reports are public. Use fictional examples. Leave out personal or client information, invoice and bank details, passwords, tokens, and security vulnerabilities. Redact screenshots before attaching them. -->

## What happened?


## What did you expect to happen?


## Steps to reproduce
1.
2.
3.

## Browser and device
Browser and version:
Device and operating system:

## Screenshots (optional)
<!-- Only attach redacted screenshots or examples using fictional data. -->
`;
// Only static prompts go to GitHub; never include workspace data or the page URL.
const newIssueUrl = `${issuesUrl}/new?${new URLSearchParams({ body: reportBody })}`;

export function ReportIssueDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="Report an issue" onClose={onClose}>
      <div className="issue-report-content">
        <p>
          Report bugs on GitHub so we can track them and follow up. A GitHub
          account is required.
        </p>
        <div className="issue-report-privacy">
          <strong>Reports are public.</strong>
          <p>
            Keep personal, client and billing details out of reports and
            screenshots. Use fictional examples. Don’t post passwords, tokens or
            security vulnerabilities.
          </p>
        </div>
        <p>
          Describe what happened, what you expected and how to reproduce it.
        </p>
        <a
          className="issue-report-link"
          href={issuesUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="View existing issues on GitHub (opens in a new tab)"
        >
          View existing issues <ExternalLink size={15} aria-hidden="true" />
        </a>
      </div>
      <footer className="modal-footer issue-report-actions">
        <button className="button secondary" type="button" onClick={onClose}>
          Cancel
        </button>
        <a
          className="button primary"
          href={newIssueUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Report on GitHub (opens in a new tab)"
        >
          <Github size={17} aria-hidden="true" />
          Report on GitHub
          <ExternalLink size={15} aria-hidden="true" />
        </a>
      </footer>
    </Dialog>
  );
}
