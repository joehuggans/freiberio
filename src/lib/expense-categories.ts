/**
 * @file Stable keys used by ledger records and backups. Labels come from i18n.ts. The
 * tax-year mappings in rules-2026.ts depend on IDs, so keep retired keys readable.
 */

import type { Message } from "./i18n";

export const expenseCategories = {
  software: {
    group: "Software and online services",
    label: "Software subscriptions",
    description: "Recurring access to applications",
  },
  ai: {
    group: "Software and online services",
    label: "AI and API usage",
    description: "Usage-based computing services",
  },
  licence: {
    group: "Software and online services",
    label: "Software licences",
    description: "Purchased software for long-term use",
  },
  hosting: {
    group: "Software and online services",
    label: "Server hosting",
    description: "Recurring hosting charges",
  },
  domain: {
    group: "Software and online services",
    label: "Domain registrations",
    description: "Registration and renewals, excluding domain purchases",
  },
  cloud: {
    group: "Software and online services",
    label: "Cloud computing",
    description: "Hosted computing capacity",
  },
  storage: {
    group: "Software and online services",
    label: "Cloud storage",
    description: "Online storage and backups",
  },
  email: {
    group: "Software and online services",
    label: "Email hosting",
    description: "Business mailboxes",
  },
  security: {
    group: "Software and online services",
    label: "Security services",
    description: "IT security and monitoring",
  },
  maintenance: {
    group: "Software and online services",
    label: "IT maintenance",
    description: "Hardware and software support",
  },
  computer: {
    group: "Equipment and assets",
    label: "Computers",
    description: "Desktop and laptop computers",
  },
  monitor: {
    group: "Equipment and assets",
    label: "Monitors",
    description: "Displays used with computers",
  },
  peripherals: {
    group: "Equipment and assets",
    label: "Peripherals",
    description: "Computer accessories and printers",
  },
  phone: {
    group: "Equipment and assets",
    label: "Phones",
    description: "Mobile handsets",
  },
  camera: {
    group: "Equipment and assets",
    label: "Cameras and audio gear",
    description: "Recording and production equipment",
  },
  tools: {
    group: "Equipment and assets",
    label: "Tools",
    description: "Durable trade or studio tools",
  },
  equipment: {
    group: "Equipment and assets",
    label: "Specialist equipment",
    description: "Other durable business equipment",
  },
  furniture: {
    group: "Equipment and assets",
    label: "Office furniture",
    description: "Desks, chairs and shelving",
  },
  rental: {
    group: "Equipment and assets",
    label: "Equipment rental",
    description: "Renting movable equipment excluding vehicles",
  },
  repairs: {
    group: "Equipment and assets",
    label: "Equipment repairs",
    description: "Maintenance of non-IT equipment",
  },
  office: {
    group: "Office and communications",
    label: "Office supplies",
    description: "Stationery and consumables",
  },
  print: {
    group: "Office and communications",
    label: "Printing",
    description: "Routine copies and business printing",
  },
  post: {
    group: "Office and communications",
    label: "Postage",
    description: "Letters and postage stamps",
  },
  courier: {
    group: "Office and communications",
    label: "Courier services",
    description: "Delivery and transport of goods",
  },
  telephone: {
    group: "Office and communications",
    label: "Telephone",
    description: "Business calls and mobile contracts",
  },
  internet: {
    group: "Office and communications",
    label: "Internet access",
    description: "Broadband and data plans",
  },
  rent: {
    group: "Premises",
    label: "Office rent",
    description: "Dedicated business premises outside the home",
  },
  coworking: {
    group: "Premises",
    label: "Coworking",
    description: "Rent for a shared workspace",
  },
  meeting: {
    group: "Premises",
    label: "Meeting rooms",
    description: "Short-term room rental",
  },
  utilities: {
    group: "Premises",
    label: "Utilities",
    description: "Power and heating for business premises",
  },
  clean: {
    group: "Premises",
    label: "Cleaning",
    description: "Cleaning of separate business premises",
  },
  premises: {
    group: "Premises",
    label: "Premises maintenance",
    description: "Check separate maintenance disclosure",
  },
  homeRent: {
    group: "Premises",
    label: "Rent (home office as main workplace)",
    description: "Residential rent for a qualifying home office. Enter the full rent and its business-use percentage.",
  },
  home: {
    group: "Premises",
    label: "Home office",
    description: "Check room expenses or daily allowance",
  },
  subcontract: {
    group: "Client work",
    label: "Subcontractors",
    description: "Purchased services directly related to client work",
  },
  freelance: {
    group: "Client work",
    label: "Freelance collaborators",
    description: "Freelancers delivering project work",
  },
  commission: {
    group: "Client work",
    label: "Commissions",
    description: "Commissions directly tied to services",
  },
  materials: {
    group: "Client work",
    label: "Project materials",
    description: "Raw materials consumed on projects",
  },
  stock: {
    group: "Client work",
    label: "Stock for resale",
    description: "Goods purchased for resale",
  },
  supplies: {
    group: "Client work",
    label: "Specialist supplies",
    description: "Consumables used to deliver services",
  },
  law: {
    group: "Professional services",
    label: "Legal advice",
    description: "Professional legal fees",
  },
  taxAdvice: {
    group: "Professional services",
    label: "Tax advice",
    description: "Business-related tax advice",
  },
  books: {
    group: "Professional services",
    label: "Bookkeeping",
    description: "Ongoing bookkeeping services",
  },
  audit: {
    group: "Professional services",
    label: "Financial statements and audit",
    description: "Preparation and audit of accounts",
  },
  consulting: {
    group: "Professional services",
    label: "Business consulting",
    description: "General business strategy advice",
  },
  admin: {
    group: "Professional services",
    label: "Administrative support",
    description: "Outsourced office administration",
  },
  reading: {
    group: "Learning",
    label: "Professional publications",
    description: "Books and specialist journals",
  },
  course: {
    group: "Learning",
    label: "Courses",
    description: "Job-related training fees",
  },
  conference: {
    group: "Learning",
    label: "Conferences",
    description: "Training events excluding travel",
  },
  exam: {
    group: "Learning",
    label: "Examinations and certifications",
    description: "Professional qualification fees",
  },
  ads: {
    group: "Marketing",
    label: "Advertising",
    description: "Paid campaigns and listings",
  },
  website: {
    group: "Marketing",
    label: "Website services",
    description: "Ongoing promotional website work",
  },
  flyer: {
    group: "Marketing",
    label: "Printed marketing",
    description: "Brochures and promotional materials",
  },
  sponsor: {
    group: "Marketing",
    label: "Sponsorships",
    description: "Check business consideration",
  },
  gift: {
    group: "Marketing",
    label: "Business gifts",
    description: "Check recipient and annual limits",
  },
  entertainment: {
    group: "Marketing",
    label: "Client entertainment",
    description: "Business meals with guests",
  },
  rail: {
    group: "Travel",
    label: "Rail",
    description: "Business train tickets",
  },
  air: {
    group: "Travel",
    label: "Flights",
    description: "Business air travel",
  },
  transit: {
    group: "Travel",
    label: "Local transport",
    description: "Bus, tram and underground",
  },
  taxi: {
    group: "Travel",
    label: "Taxis",
    description: "Business taxi journeys",
  },
  lodging: {
    group: "Travel",
    label: "Accommodation",
    description: "Hotels on business trips",
  },
  incidentals: {
    group: "Travel",
    label: "Travel incidentals",
    description: "Other trip costs excluding fares and meals",
  },
  meals: {
    group: "Travel",
    label: "Travel meals",
    description: "Check applicable daily allowances",
  },
  lease: {
    group: "Vehicles",
    label: "Vehicle leasing",
    description: "Lease payments for business vehicles",
  },
  fuel: {
    group: "Vehicles",
    label: "Fuel and charging",
    description: "Vehicle energy purchases",
  },
  carRepair: {
    group: "Vehicles",
    label: "Vehicle repairs",
    description: "Servicing and repairs",
  },
  carInsurance: {
    group: "Vehicles",
    label: "Vehicle insurance",
    description: "Vehicle premiums",
  },
  carTax: {
    group: "Vehicles",
    label: "Vehicle tax",
    description: "Motor vehicle taxes",
  },
  parking: {
    group: "Vehicles",
    label: "Parking",
    description: "Parking charges",
  },
  toll: { group: "Vehicles", label: "Tolls", description: "Road charges" },
  bank: {
    group: "Finance",
    label: "Bank fees",
    description: "Business account charges",
  },
  processing: {
    group: "Finance",
    label: "Payment processing",
    description: "Payment provider charges",
  },
  conversion: {
    group: "Finance",
    label: "Currency conversion fees",
    description: "Separately identified exchange fees",
  },
  assetInterest: {
    group: "Finance",
    label: "Asset financing interest",
    description: "Interest on dedicated asset loans",
  },
  interest: {
    group: "Finance",
    label: "Other interest",
    description: "Check restrictions on interest deductions",
  },
  liability: {
    group: "Insurance and membership",
    label: "Professional liability",
    description: "Professional indemnity insurance",
  },
  insurance: {
    group: "Insurance and membership",
    label: "Other business insurance",
    description: "Excludes vehicles and buildings",
  },
  membership: {
    group: "Insurance and membership",
    label: "Professional dues",
    description: "Professional association memberships",
  },
  chamber: {
    group: "Insurance and membership",
    label: "Chamber fees",
    description: "Required chamber membership",
  },
  permit: {
    group: "Insurance and membership",
    label: "Permits",
    description: "Business licences and public fees",
  },
  staff: {
    group: "Other",
    label: "Employee costs",
    description: "Check wages and payroll charges",
  },
  waste: {
    group: "Other",
    label: "Waste disposal",
    description: "Commercial waste services",
  },
  shipping: {
    group: "Other",
    label: "Packaging and shipping",
    description: "Packing materials and freight",
  },
  otherSupplies: {
    group: "Other",
    label: "Other operating supplies",
    description: "Other business consumables",
  },
  other: {
    group: "Other",
    label: "Other expenses",
    description: "Check purpose and tax allocation",
  },
} as const satisfies Record<
  string,
  { group: Message; label: Message; description: Message }
>;

export type Category = keyof typeof expenseCategories;

// Stored IDs also cover historical records and backup imports.
export const categoryIds = Object.keys(expenseCategories) as Category[];

/**
 * Allow historical stock entries to round-trip while omitting that choice for new
 * items.
 */
export const isSelectableCategory = (id: Category): boolean => id !== "stock";

export const selectableCategoryIds = categoryIds.filter(isSelectableCategory);
