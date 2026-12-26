/**
 * @file Select billing defaults through ProfilePage. The browser resolves inherited
 * rates in src/lib/billing.ts.
 */

import { ProfilePage } from "@/components/workspace-page";

export default function Page() {
  return <ProfilePage section="billing" />;
}
