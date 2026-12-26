/**
 * @file Fictional version-one workspace for validation, encryption and compatibility
 * tests. Keep the historical format intact when introducing a newer backup version.
 */

import type { WorkspaceBackup } from "../../src/lib/workspace-backup";

/**
 * Return a fresh object graph so a test can corrupt a field without leaking that
 * mutation into another case.
 */
export function exampleBackup(): WorkspaceBackup {
  const date = "2026-12-01T10:00:00.000Z";
  return {
    format: "freiberio-workspace",
    version: 1,
    exportedAt: "2026-12-13T12:00:00.000Z",
    workspace: { name: "Example workspace", createdAt: date },
    businessProfile: {
      legalName: "Example freelancer",
      tradingName: "",
      email: "example@example.test",
      phone: "",
      addressLine1: "Example street 1",
      addressLine2: "",
      postalCode: "10115",
      city: "Berlin",
      countryCode: "DE",
      taxNumber: "Fictional reference",
      vatId: "",
      vatStatus: "REGULAR",
      vatFrequency: "QUARTERLY",
      accountHolder: "Example freelancer",
      iban: "",
      bic: "",
      currencyCode: "GBP",
      defaultHourlyRateMinor: 6000,
      paymentTermsDays: 14,
      updatedAt: date,
    },
    clients: [
      {
        id: "client-1",
        name: "Home",
        email: "client@example.test",
        notes: "Not translated: Grüße",
        billingCurrency: "GBP",
        hourlyRateMinor: 0,
        billingName: "Example client Ltd",
        addressLine1: "Example street 2",
        addressLine2: "",
        postalCode: "12345",
        city: "Example city",
        countryCode: "GB",
        vatId: "",
        archived: true,
        createdAt: date,
      },
    ],
    projects: [
      {
        id: "project-1",
        clientId: "client-1",
        name: "Example work",
        color: "#1d4ed8",
        billable: true,
        currencyCode: "GBP",
        hourlyRateMinor: 6000,
        archived: true,
        createdAt: date,
      },
    ],
    entries: [
      {
        id: "entry-1",
        projectId: "project-1",
        description: "Saved description",
        status: "UNBILLED",
        startedAt: date,
        endedAt: "2026-12-01T11:00:01.000Z",
        durationSeconds: 3601,
        invoiceLineId: "line-1",
        createdAt: date,
        updatedAt: date,
      },
    ],
    invoices: [
      {
        id: "invoice-1",
        clientId: "client-1",
        clientName: "Historical client name",
        title: "Historical title",
        currencyCode: "GBP",
        periodFrom: null,
        periodTo: null,
        notes: "Saved invoice text",
        subtotalMinor: 6002,
        vatMinor: 1140,
        totalMinor: 7142,
        version: 4,
        createdAt: date,
        updatedAt: date,
        lines: [
          {
            id: "line-1",
            position: 0,
            description: "Saved invoice description",
            quantity: "1.000278",
            unit: "HOUR",
            unitRateMinor: 6000,
            amountMinor: 6002,
            vatRateBasisPoints: 1900,
            vatReasonCode: null,
            vatReasonText: "",
            vatAmountMinor: 1140,
            trackedSeconds: 3601,
            sourceEntries: [
              {
                id: "entry-1",
                updatedAt: date,
                description: "Saved description",
                projectId: "project-1",
                projectName: "Historical project name",
                startedAt: date,
                durationSeconds: 3601,
              },
            ],
          },
        ],
      },
    ],
  };
}
