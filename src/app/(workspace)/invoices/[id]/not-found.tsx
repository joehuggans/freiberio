import Link from "next/link";
export default function NotFound() {
  return (
    <main className="route-message">
      <h1>Invoice not found</h1>
      <p>This draft is no longer available.</p>
      <Link className="button secondary" href="/invoices">
        Back to invoices
      </Link>
    </main>
  );
}
