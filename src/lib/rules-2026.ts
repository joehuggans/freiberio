/**
 * @file DE-2026.2 form mappings and preview parameters used by accounting-2026.ts.
 * See the BMF forms, ELSTER instructions and unverified category assumptions in
 * docs/accounting.md#form-definitions-and-assumptions.
 */

import type { Message } from "./i18n";
import type { Category } from "./expense-categories";
import { outsideEuExport } from "./vat";

/**
 * Product interpretations of the 2026 Anlage EÜR. Each number is a line, resolved to
 * a Kennzahl through rules2026.euer. Keep released mappings stable. See
 * docs/accounting.md#form-definitions-and-assumptions.
 */
export const category2026 = {
  software: 51,
  ai: 51,
  licence: "software",
  hosting: 51,
  domain: 51,
  cloud: 51,
  storage: 51,
  email: 51,
  security: 51,
  maintenance: 51,
  computer: "it",
  monitor: "peripheral",
  peripherals: "peripheral",
  phone: "phone",
  camera: "equipment",
  tools: "equipment",
  equipment: "equipment",
  furniture: "furniture",
  rental: 48,
  repairs: 49,
  office: 52,
  print: 52,
  post: 52,
  courier: 54,
  telephone: 44,
  internet: 44,
  rent: 40,
  coworking: 40,
  meeting: 40,
  utilities: 42,
  clean: 42,
  premises: "review",
  homeRent: 66,
  home: "review",
  subcontract: 30,
  freelance: 30,
  commission: 30,
  materials: 29,
  stock: 29,
  supplies: 29,
  law: 47,
  taxAdvice: 47,
  books: 47,
  audit: 47,
  consulting: 61,
  admin: 61,
  reading: 52,
  course: 46,
  conference: 46,
  exam: 46,
  ads: 55,
  website: 55,
  flyer: 55,
  sponsor: "review",
  gift: "review",
  entertainment: "review",
  rail: 71,
  air: 71,
  transit: 71,
  taxi: 71,
  lodging: 45,
  incidentals: 45,
  meals: "review",
  lease: "review",
  fuel: "review",
  carRepair: "review",
  carInsurance: "review",
  carTax: "review",
  parking: "review",
  toll: "review",
  bank: 61,
  processing: 61,
  conversion: 61,
  assetInterest: 56,
  interest: "review",
  liability: 50,
  insurance: 50,
  membership: 50,
  chamber: 50,
  permit: 50,
  staff: "review",
  waste: 53,
  shipping: 54,
  otherSupplies: 61,
  other: "review",
} as const satisfies Record<Category, number | string>;

/**
 * Release identity and form coordinates for the 2026 preview. Monetary thresholds are
 * cents. A changed interpretation needs an explicit compatibility decision.
 */
export const rules2026 = {
  id: "DE-2026.2",
  year: 2026,
  validFrom: "2026-01-01",
  validThrough: "2026-12-31",
  help: {
    EÜR: "help_euer_ufa_77_2026",
    UStVA: "help_ustva_2026",
    "USt 2 A": "help_ust_ufa_50_2026",
  },
  gwg: 80000,
  register: 25000,
  life: {
    it: 1,
    software: 1,
    peripheral: 1,
    phone: 5,
    furniture: 13,
    equipment: null,
  },
  standard: 1900,
  reduced: 700,
  euer: {
    12: 111,
    15: 112,
    16: 103,
    17: 140,
    18: 141,
    29: 100,
    30: 110,
    33: 131,
    34: 130,
    37: 132,
    40: 150,
    42: 151,
    44: 280,
    45: 221,
    46: 281,
    47: 194,
    48: 222,
    49: 225,
    50: 223,
    51: 228,
    52: 229,
    53: 226,
    54: 227,
    55: 224,
    56: 232,
    58: 185,
    59: 186,
    61: 183,
    66: 172,
    71: 146,
    107: 122,
    108: 123,
  },
  // Column order in both maps is UStVA, annual USt 2 A.
  vat: {
    standard: [81, 177],
    reduced: [86, 275],
    eu: [21, 721],
    domestic: [60, 209],
    export: [45, 205],
    input: [66, 320],
    euBase: [46, 846],
    euTax: [47, 847],
    otherBase: [84, 877],
    otherTax: [85, 878],
    reverseInput: [67, 467],
  },
} as const;

const expensesAndIncome = {
  12: "Small business income",
  15: "Taxable business income before VAT",
  16: "Exempt, non-taxable and reverse charge income",
  17: "VAT collected",
  18: "VAT refunded by the tax office",
  29: "Goods and materials",
  30: "Subcontracted services",
  33: "Depreciation of intangible assets",
  34: "Depreciation of movable assets",
  37: "Low-value assets",
  40: "Rent for business premises",
  42: "Other business property costs",
  44: "Phone and internet",
  45: "Accommodation and incidental travel costs",
  46: "Professional training",
  47: "Legal, tax and bookkeeping services",
  48: "Rent and leasing of movable equipment",
  49: "Equipment repairs and maintenance",
  50: "Contributions, fees and insurance",
  51: "Ongoing IT costs",
  52: "Office supplies, postage and professional publications",
  53: "Waste collection and disposal",
  54: "Packaging and transport",
  55: "Advertising",
  56: "Interest on fixed asset financing",
  58: "Deductible input VAT paid",
  59: "VAT paid to the tax office",
  61: "Other fully deductible business expenses",
  66: "Deductible home office expenses",
  71: "Other actual travel costs",
  107: "Private withdrawals",
  108: "Owner contributions",
} as const satisfies Record<keyof typeof rules2026.euer, Message>;

export const vatLines = {
  standard: [13, 24],
  reduced: [14, 27],
  eu: [35, 80],
  domestic: [34, 76],
  export: [36, 81],
  input: [38, 85],
  euBase: [30, 71],
  euTax: [30, 71],
  otherBase: [32, 73],
  otherTax: [32, 73],
  reverseInput: [41, 89],
} as const satisfies Record<
  keyof typeof rules2026.vat,
  readonly [number, number]
>;

const vatLabels = {
  standard: "Taxable sales at 19%",
  reduced: "Taxable sales at 7%",
  eu: "B2B services supplied in other EU countries",
  domestic: "Domestic sales where the customer owes VAT",
  export: outsideEuExport.label,
  input: "Deductible input VAT on purchases",
  euBase: "EU services received under reverse charge",
  euTax: "VAT owed on EU services",
  otherBase: "Other purchases under reverse charge",
  otherTax: "VAT owed on other reverse charge purchases",
  reverseInput: "Deductible input VAT under reverse charge",
} as const satisfies Record<keyof typeof rules2026.vat, Message>;

/**
 * Resolve a displayed label from an EÜR line or a form-specific VAT field. A Kennzahl
 * alone is not unique across forms.
 */
export function fieldDescription(field: {
  line?: number;
  field: number;
  form: "EÜR" | "UStVA" | "USt 2 A";
}): Message {
  if (field.form === "EÜR")
    return expensesAndIncome[field.line as keyof typeof expensesAndIncome];
  const key = (Object.keys(vatLabels) as (keyof typeof vatLabels)[]).find(
    (k) => rules2026.vat[k][field.form === "UStVA" ? 0 : 1] === field.field,
  );
  return key ? vatLabels[key] : "Check the tax treatment.";
}
